/**
 * End-to-end click-through of the MCP Inspector extension, driven like a real
 * user: open the view, connect, list tools, run, render, reuse an execution,
 * inspect the protocol, read findings, and disconnect.
 *
 * Surfaces:
 *   node scripts/e2e.mjs --surface web      # VS Code for the Web (needs the
 *                                           # workbench server + HTTP fixture)
 *   node scripts/e2e.mjs --surface desktop  # desktop VS Code via Electron
 *
 * Options: --keep-going  continue after a failed scenario.
 */
import { _electron as electron } from "playwright-core";
import { chromium } from "playwright-core";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawn } from "node:child_process";

const repo = process.cwd();
const surfaceFlag = process.argv.find((a) => a.startsWith("--surface="))?.split("=")[1];
const surfaceAt = process.argv.indexOf("--surface");
const surface =
  surfaceFlag ??
  (surfaceAt >= 0 ? process.argv[surfaceAt + 1] : undefined) ??
  (process.argv.includes("--desktop") ? "desktop" : "web");
const keepGoing = process.argv.includes("--keep-going");
const SHOTS = process.env.E2E_SHOTS ?? resolve(tmpdir(), "mcp-e2e");

const WEB_URL = process.env.E2E_URL ?? "http://localhost:3000";
const HTTP_FIXTURE = process.env.E2E_FIXTURE ?? "http://127.0.0.1:3979/mcp";
const DICE_STDIO = resolve(repo, "fixtures/good-dice/server.mjs");
const BROKEN_STDIO = (name) => resolve(repo, "fixtures", name, "server.mjs");

const spawns = [];

async function reachable(url, body) {
  try {
    const res = await fetch(url, body
      ? {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
          body: JSON.stringify(body),
        }
      : undefined);
    return res.ok || res.status === 405 || res.status === 400;
  } catch {
    return false;
  }
}

async function waitUntil(fn, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

const INIT = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } };

/** Start the HTTP fixture and the web workbench if they are not already up. */
async function ensureWebServers() {
  if (!(await reachable(HTTP_FIXTURE, INIT))) {
    const port = new URL(HTTP_FIXTURE).port || "80";
    log("starting HTTP fixture on", port);
    spawns.push(spawn(process.execPath, [resolve(repo, "fixtures/http-dice/server.mjs"), "--port", port], { stdio: "ignore" }));
    if (!(await waitUntil(() => reachable(HTTP_FIXTURE, INIT), 20000))) throw new Error("HTTP fixture did not start");
  }
  if (!(await reachable(WEB_URL))) {
    const port = new URL(WEB_URL).port || "3000";
    log("starting web workbench on", port);
    spawns.push(
      spawn(
        process.execPath,
        [resolve(repo, "node_modules/@vscode/test-web/out/server/index.js"), "--browser", "none", `--extensionDevelopmentPath=${repo}`, "--port", port],
        { cwd: repo, stdio: "ignore" },
      ),
    );
    if (!(await waitUntil(() => reachable(WEB_URL), 40000))) throw new Error("web workbench did not start");
  }
}

const log = (...a) => console.log("[e2e]", ...a);

/* ---------------------------------------------------------------- helpers */

/** Locate a desktop VS Code (Electron) binary: installed or in the test cache. */
function findVsCodeBinary() {
  const candidates = [
    "/Applications/Visual Studio Code.app/Contents/MacOS/Code",
    "/Applications/Visual Studio Code - Insiders.app/Contents/MacOS/Code - Insiders",
  ];
  for (const c of candidates) if (existsSync(c)) return c;

  const root = resolve(repo, ".vscode-test");
  if (existsSync(root)) {
    for (const dir of readdirSync(root)) {
      const base = resolve(root, dir);
      for (const rel of [
        "Visual Studio Code.app/Contents/MacOS/Code",
        "code",
        "bin/code",
        "Code.exe",
      ]) {
        const p = resolve(base, rel);
        if (existsSync(p)) return p;
      }
    }
  }
  return undefined;
}

async function clickInAnyFrame(page, role, name, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const f of page.frames()) {
      const loc = f.getByRole(role, { name });
      if (await loc.count().catch(() => 0)) {
        try {
          await loc.first().click({ timeout: 3000 });
          return f;
        } catch {}
      }
    }
    await page.waitForTimeout(400);
  }
  throw new Error(`could not click ${role} "${name}"`);
}

async function frameWith(page, selector, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const f of page.frames()) {
      if (await f.locator(selector).count().catch(() => 0)) return f;
    }
    await page.waitForTimeout(400);
  }
  return null;
}

async function waitText(page, selector, re, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    for (const f of page.frames()) {
      const loc = f.locator(selector);
      if (await loc.count().catch(() => 0)) {
        last = await loc.first().innerText().catch(() => "");
        if (re.test(last)) return { frame: f, text: last };
      }
    }
    await page.waitForTimeout(300);
  }
  return { frame: null, text: last };
}

/** The Inspector panel webview (not the App view, which also defines #status). */
const panel = () => frameWith(page, "#connectButton");

async function waitFrameText(frame, selector, re, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    if (frame) last = await frame.locator(selector).innerText().catch(() => last);
    if (re.test(last)) return { frame, text: last };
    await page.waitForTimeout(300);
  }
  return { frame: null, text: last };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ---------------------------------------------------------------- driver */

/**
 * A tiny assertion harness. `scenario(name, fn)` runs fn with `t`:
 *   t.ok / t.eq / t.match, plus the shared page/frame helpers.
 */
function makeRunner(page) {
  const results = [];
  let current = null;

  const t = {
    page,
    step(desc, ok, detail = "") {
      current.steps.push({ desc, ok });
      log(`  ${ok ? "PASS" : "FAIL"} ${desc}${detail ? " — " + detail : ""}`);
    },
    ok(desc, cond, detail = "") {
      t.step(desc, !!cond, detail);
    },
    match(desc, text, re) {
      t.step(desc, re.test(text ?? ""), JSON.stringify((text ?? "").slice(0, 80)));
    },
    async frame(selector, timeout) {
      return frameWith(page, selector, timeout);
    },
    async click(role, name, timeout) {
      return clickInAnyFrame(page, role, name, timeout);
    },
    async wait(selector, re, timeout) {
      return waitText(page, selector, re, timeout);
    },
    async shot(name) {
      await page.screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => {});
    },
  };

  async function scenario(name, fn) {
    current = { name, steps: [] };
    results.push(current);
    log(`\n▶ ${name}`);
    try {
      await fn(t);
    } catch (e) {
      t.step("scenario crashed", false, e.message.split("\n")[0]);
      await page.screenshot({ path: `${SHOTS}/FAIL-${name}.png` }).catch(() => {});
    }
    if (!keepGoing && current.steps.some((s) => !s.ok)) {
      throw new Error(`scenario "${name}" failed; stopping`);
    }
  }

  return { scenario, results, t };
}

/* ---------------------------------------------------------------- connect */

async function openPanel(t) {
  // Reuse an already-open panel (the sidebar button hides once one exists).
  let form = await frameWith(t.page, "#connectButton", 4000);
  if (form) return form;

  const tab = t.page.getByRole("tab", { name: "MCP Inspector" }).first();
  await tab.waitFor({ timeout: 60000 });
  await tab.click();
  await clickInAnyFrame(t.page, "button", "Create New Request");
  form = await frameWith(t.page, "#connectButton");
  if (!form) throw new Error("Inspector panel did not open");
  return form;
}

async function connect(t, form, target) {
  if (target.kind === "http") {
    await form.locator("#transportType").selectOption("remote");
    await form.locator("#serverUrl").fill(target.url);
  } else {
    await form.locator("#transportType").selectOption("stdio");
    await form.locator("#command").fill(target.command);
    await form.locator("#scriptArgs").fill(target.args ?? "");
  }
  await form.locator("#connectButton").click();
  const connected = await t.wait("body", /roll_dice/, 45000);
  return { form, connected: !!connected.frame };
}

/* ---------------------------------------------------------------- main */

let app;
let browser;
let page;

try {
  if (surface === "web") {
    await ensureWebServers();
    log("launching Chromium against", WEB_URL);
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(WEB_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  } else {
    const code = process.env.E2E_CODE_BIN ?? findVsCodeBinary();
    if (!code) {
      throw new Error("Could not find a VS Code desktop binary; set E2E_CODE_BIN");
    }
    log("launching desktop VS Code:", code);
    app = await electron.launch({
      executablePath: code,
      args: [
        `--user-data-dir=${resolve(tmpdir(), "vsc-e2e-profile")}`,
        `--extensions-dir=${resolve(tmpdir(), "vsc-e2e-ext")}`,
        `--extensionDevelopmentPath=${repo}`,
        "--disable-workspace-trust",
        "--skip-welcome",
        "--skip-release-notes",
        // Required to run headlessly in CI containers.
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
      ],
      timeout: 60000,
    });
    page = await app.firstWindow({ timeout: 60000 });
    await page.waitForTimeout(6000);
  }

  const { scenario, results } = makeRunner(page);
  const httpTarget = { kind: "http", url: HTTP_FIXTURE };
  const stdioDice = { kind: "stdio", command: "node", args: DICE_STDIO };
  const mainTarget = surface === "web" ? httpTarget : stdioDice;

  // Findings: connect to a server whose UI resource has the wrong MIME.
  // Run first, from a fresh panel, so the flow is deterministic.
  if (surface === "desktop") {
    await scenario("findings for a broken server", async (t) => {
      const form = await openPanel(t);
      await form.locator("#transportType").selectOption("stdio");
      await form.locator("#command").fill("node");
      await form.locator("#scriptArgs").fill(BROKEN_STDIO("wrong-mime"));
      await form.locator("#connectButton").click();
      const found = await t.wait("body", /APP\d{3}/, 40000);
      const body = await form.locator("body").innerText().catch(() => "");
      t.ok("a finding card is shown for the broken server", !!found.frame || /APP\d{3}/.test(body), body.replace(/\n/g, " ").slice(0, 140));
      await t.shot("0-findings");
      await clickInAnyFrame(page, "button", "Disconnect", 10000).catch(() => {});
      await page.waitForTimeout(800);
    });
  }

  await scenario("connect and list tools + MCP App", async (t) => {
    const form = await openPanel(t);
    const { connected } = await connect(t, form, mainTarget);
    t.ok("connected and listed roll_dice", connected);
    const text = await form.locator("body").innerText();
    t.match("status shows connected", text, /Connected/);
    t.match("tool has the MCP App badge", text, /MCP App/);
    t.match("app card present", text, /ui:\/\/dice\/view\.html/);
    t.match("app starts unrendered", text, /Not rendered/);
    await t.shot("1-connected");
  });

  await scenario("run a tool with its schema", async (t) => {
    const form = await frameWith(page, "#connectButton");
    await form
      .locator(".tool-container")
      .filter({ hasText: "roll_dice" })
      .getByRole("button", { name: "Run" })
      .click();
    const modal = await frameWith(page, "#toolFields");
    t.ok("tool modal opened", !!modal);
    const field = modal.locator("#toolFields input").first();
    await field.fill("8");
    await modal.locator("#executeButton").click();
    const done = await t.wait("#responseHeader", /success/i, 20000);
    t.ok("tool executed and returned a result", !!done.frame, done.text);
    // The modal keeps the response visible; close it before the next step.
    await modal.getByRole("button", { name: "Cancel" }).click().catch(() => {});
    await page.waitForTimeout(600);
    await t.shot("2-ran-tool");
  });

  await scenario("executions panel records the run", async (t) => {
    const form = await frameWith(page, "#executionsPanel");
    await form.locator("#executionsPanel").evaluate((el) => { el.open = true; });
    await page.waitForTimeout(300);
    const count = await form.locator("#executionCount").innerText().catch(() => "0");
    t.ok("an execution is listed", Number(count) >= 1, `count=${count}`);
    const summary = await form.locator("#executionsList").innerText();
    t.match("execution shows the tool name", summary, /roll_dice/);
    t.match("execution shows status and duration", summary, /success\s*·\s*\d+ms/);
    await form.locator("#executionsList .execution").first().evaluate((el) => { el.open = true; });
    await page.waitForTimeout(200);
    const detail = await form.locator("#executionsList").innerText();
    t.match("execution records arguments", detail, /Arguments/);
    t.match("execution records the source", detail, /Source:\s*manual/);
    await t.shot("2b-executions");
  });

  await scenario("render here with no execution context", async (t) => {
    const form = await frameWith(page, "#connectButton");
    await form.getByRole("button", { name: "Render here" }).click();
    const dice = await t.wait("#dice", /…|\?|🎲/, 25000);
    t.ok("app view mounted", !!dice.frame, `dice=${dice.text}`);
    const status = await dice.frame.locator("#status").innerText().catch(() => "");
    t.match("app initialized with the host", status, /initialized with/);
    await t.shot("3-rendered");
  });

  await scenario("render with a saved execution context", async (t) => {
    const form = await frameWith(page, "#connectButton");
    const select = form.locator(".app-execution");
    const options = await select.locator("option").allInnerTexts();
    const real = options.find((o) => /roll_dice/.test(o));
    t.ok("saved execution offered as context", !!real, real);
    await select.selectOption({ label: real });
    await form.getByRole("button", { name: "Render here" }).click();
    const dice = await t.wait("#dice", /🎲\s*\d+\s*\/\s*\d+/, 25000);
    t.ok("app renders the saved result", !!dice.frame, `dice=${dice.text}`);
    await t.shot("4-context");
  });

  await scenario("run & render executes once and shows the result", async (t) => {
    const form = await frameWith(page, "#connectButton");
    await form.getByRole("button", { name: "Run & render" }).click();
    await page.waitForTimeout(1000);
    await form.getByRole("button", { name: "Execute" }).click();
    const dice = await t.wait("#dice", /🎲\s*\d+\s*\/\s*\d+/, 30000);
    t.ok("run & render shows the result", !!dice.frame, `dice=${dice.text}`);
    await form.getByRole("button", { name: "Cancel" }).click().catch(() => {});
    await page.waitForTimeout(600);
    await t.shot("5-run-and-render");
  });

  await scenario("protocol drawer shows the real traffic", async (t) => {
    const form = await panel();
    await form.locator("#protocolToggle").click();
    const drawer = await frameWith(page, "#protocolList");
    await page.waitForTimeout(1200);
    const text = await drawer.locator("#protocolList").innerText().catch(() => "");
    t.ok("protocol drawer opened", text.length > 0);
    t.match("history is grouped", text, /tool execution|app initialization|resource loading/i);
    await form.locator("#protocolRawButton").click();
    await page.waitForTimeout(800);
    const raw = await drawer.locator("#protocolList").innerText().catch(() => "");
    t.match("raw view lists messages", raw, /tools\/call|resources\/read|initialize/);
    await t.shot("6-protocol");
    // Close the drawer so it cannot block later clicks.
    await form.locator("#protocolDrawer").getByRole("button", { name: "Close" }).click().catch(() => {});
    await page.waitForTimeout(500);
  });

  await scenario("disconnect clears the session", async (t) => {
    const form = await panel();
    const had = await clickInAnyFrame(page, "button", "Disconnect", 8000).then(() => true).catch(() => false);
    if (!had) {
      const status = await waitFrameText(form, "#status", /Not connected/, 3000);
      t.ok("already disconnected as expected", !!status.frame, status.text);
      return;
    }
    const status = await waitFrameText(form, "#status", /Not connected/, 15000);
    t.ok("status returns to disconnected", !!status.frame, status.text);
  });

  const flat = results.flatMap((r) => r.steps);
  const failed = flat.filter((s) => !s.ok);
  console.log(`\n[e2e:${surface}] ${flat.length - failed.length}/${flat.length} checks passed across ${results.length} scenarios`);
  process.exitCode = failed.length ? 1 : 0;
} catch (e) {
  console.error("[e2e] aborted:", e.message);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  await browser?.close().catch(() => {});
  for (const c of spawns) {
    try {
      c.kill();
    } catch {}
  }
}
