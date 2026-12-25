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
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import net from "node:net";
import http from "node:http";
import https from "node:https";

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

/* Auth fixtures */
const DICE_HTTP_SERVER = resolve(repo, "fixtures/http-dice/server.mjs");
const OAUTH_FIXTURE_PORT = 3981;
const OAUTH_FIXTURE_URL = `https://127.0.0.1:${OAUTH_FIXTURE_PORT}/mcp`;
const TOKEN_FIXTURE_PORT = 3980;
const TOKEN_FIXTURE_URL = `http://127.0.0.1:${TOKEN_FIXTURE_PORT}/mcp`;
const TOKEN_SECRET = "dev-secret";
const SKILLS_FIXTURE_PORT = 3982;
const SKILLS_FIXTURE_URL = `http://127.0.0.1:${SKILLS_FIXTURE_PORT}/mcp`;
const SKILLS_HTTP_SERVER = resolve(repo, "fixtures/skills-http/server.mjs");
const OAUTH_DICE_SERVER = resolve(repo, "fixtures/oauth-dice/server.mjs");
const TLS_ECHO_SERVER = resolve(repo, "src/test/fixtures/tls-echo-server.cjs");
const TLS_DIR = resolve(repo, "src/test/fixtures/tls");
const CA_CRT = resolve(TLS_DIR, "ca.crt");
const SERVER_CRT = resolve(TLS_DIR, "server.crt");
const SERVER_KEY = resolve(TLS_DIR, "server.key");
const CLIENT_CRT = resolve(TLS_DIR, "client.crt");
const CLIENT_KEY = resolve(TLS_DIR, "client.key");
const REAL_OAUTH_URL = process.env.E2E_REAL_OAUTH_URL;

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

/* ---------------------------------------------------------------- fixtures */

function portOpen(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const finish = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    setTimeout(() => finish(false), 600);
  });
}

function startFixture(args, ready, timeoutMs = 20000) {
  const child = spawn(process.execPath, args, { cwd: repo, stdio: ["ignore", "pipe", "pipe"] });
  spawns.push(child);
  return new Promise((resolve, reject) => {
    // Only match on the fixture's output; never embed it in error messages,
    // which would copy process output into logs.
    let out = "";
    const timer = setTimeout(
      () => reject(new Error(`fixture did not start: ${args[0]}`)),
      timeoutMs,
    );
    child.stdout.on("data", (data) => {
      out += String(data);
      const match = out.match(ready);
      if (match) {
        clearTimeout(timer);
        resolve({ child, match });
      }
    });
    child.stderr.on("data", (data) => {
      out += String(data);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (!out.match(ready)) reject(new Error(`fixture exited ${code}`));
    });
  });
}

async function ensureTokenFixture() {
  if (!(await portOpen(TOKEN_FIXTURE_PORT))) {
    log("starting token-auth HTTP fixture on", TOKEN_FIXTURE_PORT);
    await startFixture(
      [DICE_HTTP_SERVER, "--port", String(TOKEN_FIXTURE_PORT), "--token", TOKEN_SECRET],
      /LISTENING/,
    );
  }
}

async function ensureSkillsFixture() {
  if (!(await portOpen(SKILLS_FIXTURE_PORT))) {
    log("starting MCP Skills HTTP fixture on", SKILLS_FIXTURE_PORT);
    await startFixture(
      [SKILLS_HTTP_SERVER, "--port", String(SKILLS_FIXTURE_PORT)],
      /LISTENING/,
    );
  }
}

async function ensureOAuthFixture() {
  if (!(await portOpen(OAUTH_FIXTURE_PORT))) {
    log("starting OAuth 2.1 fixture on", OAUTH_FIXTURE_PORT);
    await startFixture([OAUTH_DICE_SERVER, "--port", String(OAUTH_FIXTURE_PORT)], /LISTENING/);
  }
}

/** Act as the user's browser: follow an authorize redirect to the loopback callback. */
function browserVisit(url, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 5) return reject(new Error("too many redirects"));
    const target = new URL(url);
    const transport = target.protocol === "https:" ? https : http;
    const request = transport.get(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname + target.search,
        ca: readFileSync(CA_CRT),
        headers: { accept: "text/html" },
      },
      (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => {
          if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
            resolve(browserVisit(new URL(response.headers.location, url).toString(), depth + 1));
          } else {
            resolve({ status: response.statusCode, body: body.slice(0, 400) });
          }
        });
      },
    );
    request.on("error", reject);
  });
}

/** Call a test-only hook on the OAuth fixture (expire tokens, read grants). */
function oauthFixture(method, path) {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        hostname: "127.0.0.1",
        port: OAUTH_FIXTURE_PORT,
        path,
        method,
        ca: readFileSync(CA_CRT),
        headers: { accept: "application/json" },
      },
      (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error("OAuth fixture returned invalid JSON"));
          }
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}

/* ---------------------------------------------------------------- auth forms */

/**
 * Replace `shell.openExternal` in Electron main so the E2E can play the browser,
 * and auto-confirm VS Code's native "open the external website?" dialog by
 * answering its first button (Open).
 */
async function interceptExternalLinks() {
  await app.evaluate(({ shell, dialog }) => {
    globalThis.__e2eOpened = [];
    shell.openExternal = async (url) => {
      globalThis.__e2eOpened.push(String(url));
      return true;
    };

    // Desktop VS Code routes confirmations through a native dialog
    // (Electron dialog.showMessageBox), which is not part of the page DOM.
    /** Which button a dialog should get in the E2E, or undefined to show it. */
    const promptAnswer = (args) => {
      const options = args.find((a) => a && typeof a === "object" && "message" in a) ?? {};
      const message = String(options.message ?? "");
      const buttons = Array.isArray(options.buttons) ? options.buttons : [];
      // Button order differs by platform (Linux puts "Open" last), so match by label.
      const normalize = (label) => String(label).replace(/[&_]/g, "").trim().toLowerCase();
      // "Open" the OAuth authorize URL.
      if (/open the external website/i.test(message)) {
        const index = buttons.findIndex((label) => normalize(label) === "open");
        return index >= 0 ? index : 0;
      }
      // Headless Linux has no OS keyring; VS Code asks to fall back.
      if (/OS keyring couldn't be identified/i.test(message)) {
        const index = buttons.findIndex((label) => /weaker encryption/i.test(String(label)));
        if (index >= 0) return index;
      }
      return undefined;
    };

    const originalAsync = dialog.showMessageBox.bind(dialog);
    dialog.showMessageBox = (...args) => {
      const answer = promptAnswer(args);
      if (answer !== undefined) {
        const callback = args[args.length - 1];
        if (typeof callback === "function") {
          callback(answer, false);
          return;
        }
        return Promise.resolve({ response: answer, checkboxChecked: false });
      }
      return originalAsync(...args);
    };

    const originalSync = dialog.showMessageBoxSync.bind(dialog);
    dialog.showMessageBoxSync = (...args) => {
      const answer = promptAnswer(args);
      if (answer !== undefined) return answer;
      return originalSync(...args);
    };
  });
}

const openedLinks = () => app.evaluate(() => globalThis.__e2eOpened ?? []);

/**
 * Some desktop builds render the external-link confirmation as an HTML dialog
 * in the workbench (rather than the native Electron one). Click Open there.
 */
async function confirmExternalWebsite() {
  for (const frame of page.frames()) {
    const dialog = frame
      .locator(".monaco-dialog-box")
      .filter({ hasText: /open the external website/i });
    if (!(await dialog.count().catch(() => 0))) continue;
    const open = dialog.getByRole("button", { name: "Open", exact: true });
    if (await open.count().catch(() => 0)) {
      await open.first().click().catch(() => {});
      return true;
    }
  }
  return false;
}

async function clearHeaderRows(form) {
  for (let guard = 0; guard < 10; guard++) {
    if (!(await form.locator("#headersList .remove-btn").count().catch(() => 0))) break;
    await form.locator("#headersList .remove-btn").first().click();
  }
}

async function addHeaderRow(form, name, value) {
  await form.locator(".add-header-btn").click();
  const row = form.locator("#headersList .header-row").last();
  await row.locator("input").nth(0).fill(name);
  await row.locator("input").nth(1).fill(value);
}

async function fillRemoteForm(form, { url, authMode = "oauth", headers, ca, cert, key }) {
  await form.locator("#transportType").selectOption("remote");
  await form.locator("#serverUrl").fill(url);
  await form.locator("#authMode").selectOption(authMode);
  await clearHeaderRows(form);
  for (const [name, value] of headers ?? []) await addHeaderRow(form, name, value);
  if (surface === "desktop") {
    await form.locator("#tlsCaFile").fill(ca ?? "");
    await form.locator("#tlsClientCertFile").fill(cert ?? "");
    await form.locator("#tlsClientKeyFile").fill(key ?? "");
  }
}

/** Disconnect if connected; leave the panel on the setup form. */
async function leaveDisconnected() {
  const form = await panel();
  const label = await form.locator("#connectButton").innerText().catch(() => "");
  if (/disconnect/i.test(label)) {
    await form.locator("#connectButton").click();
    await waitFrameText(form, "#status", /Not connected/, 15000);
    await page.waitForTimeout(500);
  }
  return form;
}

/**
 * Click Connect, then wait for the fresh "Connected" status. The tools list
 * keeps stale DOM text after a disconnect, so it is not a reliable signal.
 */
async function connectAndWait(form, timeout = 45000) {
  await form.locator("#connectButton").click();
  const status = await waitFrameText(form, "#status", /Connected/, timeout);
  return !!status.frame;
}

async function failureText(form) {
  await form.locator("#errorCard").waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
  const card = (await form.locator("#errorCard").innerText().catch(() => "")).replace(/\s+/g, " ");
  const details = (await form.locator("#errorCardDetails").textContent().catch(() => "")) ?? "";
  return `${card} DETAILS: ${details}`.replace(/\s+/g, " ").slice(0, 260);
}

/**
 * The full user flow on an already connected session: run the tool, inspect the
 * execution, render without context, render with the saved execution, run &
 * render, and open the protocol drawer.
 */
async function runSignedInFlow(t, form) {
  await form.getByRole("button", { name: "Render here" }).waitFor({ timeout: 20000 });

  await form
    .locator(".tool-container")
    .filter({ hasText: "roll_dice" })
    .getByRole("button", { name: "Run" })
    .click();
  const modal = await frameWith(page, "#toolFields");
  if (!modal) throw new Error("tool modal did not open");
  await modal.locator("#toolFields input").first().fill("8");
  await modal.locator("#executeButton").click();
  const executed = await waitFrameText(form, "#executionCount", /^\s*1\s*$/, 15000);
  t.ok("runs a tool and records one execution", !!executed.frame, executed.text);
  await modal.getByRole("button", { name: "Cancel" }).click().catch(() => {});
  await page.waitForTimeout(500);

  await form.locator("#executionsPanel").evaluate((el) => { el.open = true; });
  await form.locator("#executionsList .execution").first().evaluate((el) => { el.open = true; }).catch(() => {});
  await page.waitForTimeout(300);
  const executions = await form.locator("#executionsList").innerText().catch(() => "");
  t.match("execution lists the tool", executions, /roll_dice/);
  t.match("execution records arguments and source", executions, /Arguments[\s\S]*Source:\s*manual/);

  await form.getByRole("button", { name: "Render here" }).click();
  const initial = await t.wait("#dice", /…|\?/, 25000);
  t.ok("renders the app with no execution context", !!initial.frame, `dice=${initial.text}`);

  const select = form.locator(".app-execution");
  const options = await select.locator("option").allInnerTexts();
  const saved = options.find((label) => /roll_dice/.test(label));
  t.ok("saved execution offered as context", !!saved, saved);
  await select.selectOption({ label: saved });
  await form.getByRole("button", { name: "Render here" }).click();
  const contextual = await t.wait("#dice", /🎲\s*\d+\s*\/\s*\d+/, 25000);
  t.ok("renders the app with the saved execution", !!contextual.frame, `dice=${contextual.text}`);

  await form.getByRole("button", { name: "Run & render" }).click();
  await page.waitForTimeout(800);
  await form.getByRole("button", { name: "Execute" }).click();
  const second = await waitFrameText(form, "#executionCount", /^\s*2\s*$/, 15000);
  t.ok("run & render records a second execution", !!second.frame, second.text);
  await form.getByRole("button", { name: "Cancel" }).click().catch(() => {});
  await page.waitForTimeout(400);

  await form.locator("#protocolToggle").click();
  await form.locator("#protocolHierarchyButton").click().catch(() => {});
  await page.waitForTimeout(900);
  const protocol = await form.locator("#protocolList").innerText().catch(() => "");
  t.match("protocol drawer shows the traffic", protocol, /tool execution|app initialization|resource loading/i);
  await form.locator("#protocolDrawer").getByRole("button", { name: "Close" }).click().catch(() => {});
  await page.waitForTimeout(300);
}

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
let context;
let page;

try {
  if (surface === "web") {
    await ensureWebServers();
    log("launching Chromium against", WEB_URL);
    browser = await chromium.launch({ headless: true });
    // The OAuth fixture uses HTTPS with the test CA. On the web, browser trust
    // decides, so tell Chromium to accept it for this local run.
    context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 1440, height: 900 },
    });
    page = await context.newPage();
    await page.goto(WEB_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
  } else {
    const code = process.env.E2E_CODE_BIN ?? findVsCodeBinary();
    if (!code) {
      throw new Error("Could not find a VS Code desktop binary; set E2E_CODE_BIN");
    }
    // Start every run with fresh storage so OAuth has no cached token.
    const profileDir = resolve(tmpdir(), "vsc-e2e-profile");
    const extensionsDir = resolve(tmpdir(), "vsc-e2e-ext");
    rmSync(profileDir, { recursive: true, force: true });
    rmSync(extensionsDir, { recursive: true, force: true });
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
    await interceptExternalLinks();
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

  await ensureSkillsFixture();

  await scenario("lists and reads MCP Skills", async (t) => {
    const form = await leaveDisconnected();
    await fillRemoteForm(form, { url: SKILLS_FIXTURE_URL, authMode: "static" });
    const connected = await connectAndWait(form);
    t.ok(
      "connects to the skills server",
      connected,
      connected ? "" : await failureText(form),
    );

    const skills = await waitFrameText(form, "#skillsList", /dice-guide/, 10000);
    t.ok(
      "lists the server's skill",
      !!skills.frame,
      skills.text.replace(/\n/g, " ").slice(0, 120),
    );
    t.match("shows the skill description", skills.text, /How to use the dice tool/);
    const count = await waitFrameText(form, "#skillsCount", /1 skill/, 5000);
    t.ok("shows the skill count", !!count.frame, count.text);

    const card = form.locator(".skill-card").filter({ hasText: "dice-guide" });
    await card.getByRole("button", { name: "Read SKILL.md", exact: true }).click();
    let manifestShown = false;
    try {
      await card
        .locator(".skill-content")
        .filter({ hasText: "# Dice Guide" })
        .waitFor({ timeout: 10000 });
      manifestShown = true;
    } catch {}
    const manifestText = await card.locator(".skill-content").innerText().catch(() => "");
    t.ok("reads and verifies SKILL.md", manifestShown, manifestText.slice(0, 100));
    t.match("SKILL.md contains the guide", manifestText, /Roll the dice/);

    await card.getByRole("button", { name: "Read references/guide.md", exact: true }).click();
    let referenceShown = false;
    try {
      await card
        .locator(".skill-content")
        .filter({ hasText: "Dice guide reference" })
        .waitFor({ timeout: 10000 });
      referenceShown = true;
    } catch {}
    const referenceText = await card.locator(".skill-content").innerText().catch(() => "");
    t.ok("reads a skill reference file", referenceShown, referenceText.slice(0, 100));

    await card.getByRole("button", { name: "List directory /", exact: true }).click();
    let rootListingShown = false;
    try {
      await card
        .locator(".skill-content")
        .filter({ hasText: /references\// })
        .waitFor({ timeout: 10000 });
      rootListingShown = true;
    } catch {}
    const rootListing = await card.locator(".skill-content").innerText().catch(() => "");
    t.ok(
      "lists the skill root directory",
      rootListingShown && /SKILL\.md/.test(rootListing) && /inode\/directory/.test(rootListing),
      rootListing.replace(/\n/g, " ").slice(0, 140),
    );

    await card.getByRole("button", { name: "List directory references/", exact: true }).click();
    let referenceListingShown = false;
    try {
      await card
        .locator(".skill-content")
        .filter({ hasText: "guide.md" })
        .waitFor({ timeout: 10000 });
      referenceListingShown = true;
    } catch {}
    const referenceListing = await card.locator(".skill-content").innerText().catch(() => "");
    t.ok(
      "lists a nested skill directory",
      referenceListingShown && /skill:\/\/dice-guide\/references\/guide\.md/.test(referenceListing),
      referenceListing.replace(/\n/g, " ").slice(0, 140),
    );

    await form.locator("#protocolToggle").click();
    await form.locator("#protocolHierarchyButton").click().catch(() => {});
    await page.waitForTimeout(800);
    const protocol = await form.locator("#protocolList").innerText().catch(() => "");
    t.match("protocol drawer records skills/list", protocol, /skills\/list/);
    t.match("protocol drawer records skills/get", protocol, /skills\/get/);
    t.match("protocol drawer records the skill file read", protocol, /resources\/read/);
    t.match(
      "protocol drawer records the skill directory read",
      protocol,
      /resources\/directory\/read/,
    );
    await form.locator("#protocolDrawer").getByRole("button", { name: "Close" }).click().catch(() => {});

    await t.shot("skills");
    await leaveDisconnected();
  });

  // --- Authentication ------------------------------------------------------

  await ensureTokenFixture();

  await scenario("static token auth rejects a missing header and accepts the token", async (t) => {
    const form = await leaveDisconnected();
    await fillRemoteForm(form, { url: TOKEN_FIXTURE_URL, authMode: "static" });
    await form.locator("#connectButton").click();

    await form.locator("#errorCard").waitFor({ state: "visible", timeout: 25000 }).catch(() => {});
    const denied = await form.locator("#errorCard").innerText().catch(() => "");
    t.ok(
      "a missing token shows an authentication error",
      /authentication|authorization header|sign-in/i.test(denied),
      denied.replace(/\n/g, " ").slice(0, 120),
    );

    await addHeaderRow(form, "Authorization", `Bearer ${TOKEN_SECRET}`);
    const connected = await connectAndWait(form);
    t.ok("connects with the Authorization header", connected);
    const tools = await waitFrameText(form, "#toolsList", /roll_dice/, 5000);
    t.ok("lists roll_dice", !!tools.frame);
    await t.shot("auth-static-token");
    await leaveDisconnected();
  });

  if (surface === "web") {
    await ensureOAuthFixture();

    await scenario("OAuth sign-in on the web, token refresh and the full flow", async (t) => {
      const form = await leaveDisconnected();
      await fillRemoteForm(form, { url: OAUTH_FIXTURE_URL, authMode: "oauth" });
      const popupPromise = context.waitForEvent("page", { timeout: 30000 });
      await form.locator("#connectButton").click();

      const popup = await popupPromise;
      await popup.waitForURL(/\/callback\?/, { timeout: 20000 }).catch(() => {});
      const callback = new URL(popup.url());
      t.ok(
        "the workbench opens the authorization URL and the provider redirects to the callback",
        callback.pathname === "/callback" && callback.searchParams.has("code"),
        popup.url().slice(0, 80),
      );

      const stats = await oauthFixture("GET", "/__stats");
      const client = stats.clients?.find(
        (entry) => entry.clientId === stats.lastAuthorize?.clientId,
      );
      const registered = client?.redirectUris?.[0];
      t.ok(
        "the provider accepted the redirect URI the client registered",
        !!registered && stats.lastAuthorize?.redirectUri === registered,
        String(stats.lastAuthorize?.redirectUri ?? "").slice(0, 80),
      );

      // VS Code asks permission the first time an extension URI handler runs.
      await page
        .locator(".monaco-dialog-box")
        .getByRole("button", { name: "Open", exact: true })
        .first()
        .click({ timeout: 15000 })
        .catch(() => {});

      const connected = await waitFrameText(form, "#status", /Connected/, 30000);
      t.ok("connected after sign-in on the web", !!connected.frame, connected.text);
      const tools = await waitFrameText(form, "#toolsList", /roll_dice/, 5000);
      t.ok("lists roll_dice", !!tools.frame);

      // Expire the token and press Refresh: a real refresh_token grant, no new tab.
      const statsBefore = await oauthFixture("GET", "/__stats");
      await oauthFixture("POST", "/__expire");
      const tabsBefore = context.pages().length;
      await form.locator("#refreshButton").click();
      let refreshed = false;
      let latest = statsBefore;
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        latest = await oauthFixture("GET", "/__stats");
        const count = (grants) => grants.filter((grant) => grant === "refresh_token").length;
        if (count(latest.grants) > count(statsBefore.grants)) {
          refreshed = true;
          break;
        }
        await page.waitForTimeout(400);
      }
      t.ok(
        "the expired access token is refreshed with a refresh_token grant",
        refreshed,
        JSON.stringify(latest.grants),
      );
      t.ok("the refresh opens no new browser tab", context.pages().length === tabsBefore);
      const relisted = await waitFrameText(form, "#toolsList", /roll_dice/, 10000);
      t.ok("tools are listed again after the refresh", !!relisted.frame);

      await t.shot("auth-web-oauth");
      await runSignedInFlow(t, form);
      await leaveDisconnected();
    });
  }

  if (surface === "desktop") {
    await ensureOAuthFixture();

    await scenario("OAuth sign-in against an OAuth 2.1 server with a custom CA", async (t) => {
      const form = await leaveDisconnected();
      const before = (await openedLinks()).length;
      await fillRemoteForm(form, { url: OAUTH_FIXTURE_URL, authMode: "oauth", ca: CA_CRT });
      await form.locator("#connectButton").click();

      let authUrl;
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        await confirmExternalWebsite();
        authUrl = (await openedLinks())
          .slice(before)
          .find((u) => u.startsWith(`https://127.0.0.1:${OAUTH_FIXTURE_PORT}/authorize`));
        if (authUrl) break;
        await page.waitForTimeout(400);
      }
      t.ok("the extension opens the authorization URL", !!authUrl, authUrl ? authUrl.slice(0, 70) + "…" : "");
      if (authUrl) {
        const params = new URL(authUrl).searchParams;
        t.ok("requests an authorization code", params.get("response_type") === "code");
        t.ok("uses PKCE S256", params.get("code_challenge_method") === "S256");
        t.ok("sends a state value", Boolean(params.get("state")));

        const visited = await browserVisit(authUrl);
        t.ok(
          "the callback confirms the sign-in",
          visited.status === 200 && /Signed in/i.test(visited.body),
          String(visited.status),
        );

        const connected = await waitFrameText(form, "#status", /Connected/, 30000);
        t.ok("connected after sign-in", !!connected.frame, connected.text);
        const tools = await waitFrameText(form, "#toolsList", /roll_dice/, 5000);
        t.ok("lists roll_dice", !!tools.frame);

        // Let the access token expire, then Refresh. The client must run a real
        // refresh_token grant (no browser), and the full flow must still work.
        const statsBefore = await oauthFixture("GET", "/__stats");
        await oauthFixture("POST", "/__expire");
        const openedBeforeRefresh = (await openedLinks()).length;
        await form.locator("#refreshButton").click();

        let stats = statsBefore;
        let refreshed = false;
        const refreshDeadline = Date.now() + 20000;
        while (Date.now() < refreshDeadline) {
          stats = await oauthFixture("GET", "/__stats");
          const count = (grants) => grants.filter((grant) => grant === "refresh_token").length;
          if (count(stats.grants) > count(statsBefore.grants)) {
            refreshed = true;
            break;
          }
          await page.waitForTimeout(400);
        }
        t.ok(
          "the expired access token is refreshed with a refresh_token grant",
          refreshed,
          JSON.stringify(stats.grants),
        );
        t.ok("the refresh needs no new browser prompt", (await openedLinks()).length === openedBeforeRefresh);
        const relisted = await waitFrameText(form, "#toolsList", /roll_dice/, 15000);
        t.ok("tools are listed again after the refresh", !!relisted.frame);

        await runSignedInFlow(t, form);
      }
      await t.shot("auth-oauth-connected");
      await leaveDisconnected();
    });

    await scenario("OAuth reuses the saved token without a second browser sign-in", async (t) => {
      const form = await leaveDisconnected();
      const before = (await openedLinks()).length;
      await fillRemoteForm(form, { url: OAUTH_FIXTURE_URL, authMode: "oauth", ca: CA_CRT });
      const connected = await connectAndWait(form);
      t.ok("connects with the stored token", connected);
      const after = (await openedLinks()).length;
      t.ok("no new browser prompt", after === before, `opened ${after - before} new URL(s)`);
      await leaveDisconnected();
    });

    await scenario("TLS: connects with a custom CA and rejects without it", async (t) => {
      let form = await leaveDisconnected();
      const server = await startFixture(
        [TLS_ECHO_SERVER, "--cert", SERVER_CRT, "--key", SERVER_KEY],
        /PORT=(\d+)/,
      );
      const url = `https://127.0.0.1:${server.match[1]}/mcp`;
      try {
        await fillRemoteForm(form, { url, authMode: "static", ca: CA_CRT });
        const connected = await connectAndWait(form);
        t.ok(
          "connects to the HTTPS server through the CA bundle",
          connected,
          connected ? "" : await failureText(form),
        );
        const tools = await waitFrameText(form, "#toolsList", /echo/, 5000);
        t.ok("lists the echo tool", !!tools.frame);
        await t.shot("auth-tls-ca");

        form = await leaveDisconnected();
        await fillRemoteForm(form, { url, authMode: "static", ca: "" });
        await form.locator("#connectButton").click();
        await form.locator("#errorCard").waitFor({ state: "visible", timeout: 25000 }).catch(() => {});
        const denied = await form.locator("#errorCard").innerText().catch(() => "");
        t.ok(
          "rejects the self-signed server without the CA",
          /TLS|certificate/i.test(denied),
          denied.replace(/\n/g, " ").slice(0, 120),
        );
      } finally {
        server.child.kill();
      }
    });

    await scenario("mTLS: connects with a client certificate and rejects without one", async (t) => {
      let form = await leaveDisconnected();
      const server = await startFixture(
        [TLS_ECHO_SERVER, "--cert", SERVER_CRT, "--key", SERVER_KEY, "--ca", CA_CRT],
        /PORT=(\d+)/,
      );
      const url = `https://127.0.0.1:${server.match[1]}/mcp`;
      try {
        await fillRemoteForm(form, { url, authMode: "static", ca: CA_CRT, cert: CLIENT_CRT, key: CLIENT_KEY });
        const connected = await connectAndWait(form);
        t.ok(
          "connects with the client certificate and key",
          connected,
          connected ? "" : await failureText(form),
        );
        const tools = await waitFrameText(form, "#toolsList", /echo/, 5000);
        t.ok("lists the echo tool", !!tools.frame);
        await t.shot("auth-mtls");

        form = await leaveDisconnected();
        await fillRemoteForm(form, { url, authMode: "static", ca: CA_CRT, cert: "", key: "" });
        await form.locator("#connectButton").click();
        await form.locator("#errorCard").waitFor({ state: "visible", timeout: 25000 }).catch(() => {});
        const denied = await form.locator("#errorCard").innerText().catch(() => "");
        t.ok(
          "rejects the mTLS server without a client certificate",
          /TLS|certificate|handshake/i.test(denied),
          denied.replace(/\n/g, " ").slice(0, 120),
        );
      } finally {
        server.child.kill();
      }
    });

    if (REAL_OAUTH_URL) {
      await scenario(`real OAuth server: ${new URL(REAL_OAUTH_URL).host}`, async (t) => {
        const form = await leaveDisconnected();
        const before = (await openedLinks()).length;
        await fillRemoteForm(form, { url: REAL_OAUTH_URL, authMode: "oauth" });
        await form.locator("#connectButton").click();

        let authUrl;
        const deadline = Date.now() + 45000;
        while (Date.now() < deadline) {
          await confirmExternalWebsite();
          authUrl = (await openedLinks()).slice(before).find((u) => {
            try {
              return new URL(u).protocol === "https:" && new URL(u).pathname.includes("authorize");
            } catch {
              return false;
            }
          });
          if (authUrl) break;
          await page.waitForTimeout(500);
        }
        t.ok("the real authorization URL opens", !!authUrl, authUrl ? authUrl.slice(0, 90) : "");
        await t.shot("auth-real-oauth");
        // Do not complete sign-in; cancel the pending request.
        await form.locator("#connectButton").click().catch(() => {});
        await page.waitForTimeout(800);
      });
    }
  }

  const flat = results.flatMap((r) => r.steps);
  const failed = flat.filter((s) => !s.ok);
  console.log(`\n[e2e:${surface}] ${flat.length - failed.length}/${flat.length} checks passed across ${results.length} scenarios`);
  process.exitCode = failed.length ? 1 : 0;
} catch {
  console.error("[e2e] aborted");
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
