/**
 * End-to-end CLI check: runs the built CLI like a user or CI script would
 * against real STDIO and Streamable HTTP MCP servers.
 *
 * Run after `yarn compile`:
 *   yarn e2e:cli
 */
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import { resolve } from "node:path";

const repo = process.cwd();
const cli = process.env.E2E_CLI ?? resolve(repo, "packages/cli/dist/cli.js");
const SKILLS_STDIO = "stdio:node fixtures/skills-dice/server.mjs";
const GOOD_DICE_STDIO = "stdio:node fixtures/good-dice/server.mjs";
const SKILLS_HTTP_SERVER = resolve(repo, "fixtures/skills-http/server.mjs");
const SKILL_URI = "skill://dice-guide/SKILL.md";
const SKILL_ROOT = "skill://dice-guide/";
const REFERENCE_URI = "skill://dice-guide/references/guide.md";
const REFERENCE_DIR = "skill://dice-guide/references/";

const log = (...a) => console.log("[e2e:cli]", ...a);

if (!existsSync(cli)) {
  console.error(`[e2e:cli] CLI build not found at ${cli}. Run "yarn compile" first.`);
  process.exit(1);
}

function run(args, env = {}) {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [cli, ...args],
      {
        cwd: repo,
        env: { ...process.env, ...env },
        timeout: 30000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code =
          error && typeof error.code === "number" ? error.code : error ? 1 : 0;
        resolvePromise({ code, stdout, stderr });
      },
    );
  });
}

function freePort() {
  return new Promise((resolvePromise, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolvePromise(port)));
    });
  });
}

function startFixture(args, ready, timeoutMs = 20000) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: repo,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolvePromise({ child, match: out.match(ready) });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`fixture did not start: ${args[0]}`));
    }, timeoutMs);
    child.stdout.on("data", (data) => {
      out += String(data);
      if (out.match(ready)) finish();
    });
    child.stderr.on("data", (data) => {
      out += String(data);
    });
    child.once("error", (error) => finish(error));
    child.once("exit", (code) => {
      if (!out.match(ready)) finish(new Error(`fixture exited ${code}`));
    });
  });
}

function makeRunner() {
  const scenarios = [];
  let current = null;

  const t = {
    ok(desc, cond, detail = "") {
      const ok = Boolean(cond);
      current.steps.push({ desc, ok });
      const suffix = detail
        ? " — " + String(detail).replace(/\s+/g, " ").slice(0, 140)
        : "";
      log(`  ${ok ? "PASS" : "FAIL"} ${desc}${suffix}`);
    },
    eq(desc, actual, expected) {
      const ok = JSON.stringify(actual) === JSON.stringify(expected);
      t.ok(
        desc,
        ok,
        ok
          ? ""
          : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
      );
    },
    match(desc, text, re) {
      t.ok(
        desc,
        re.test(text ?? ""),
        JSON.stringify((text ?? "").replace(/\s+/g, " ").slice(0, 100)),
      );
    },
  };

  async function scenario(name, fn) {
    current = { name, steps: [] };
    scenarios.push(current);
    log(`\n▶ ${name}`);
    try {
      await fn(t);
    } catch (error) {
      t.ok(
        "scenario crashed",
        false,
        String(error?.message ?? error).split("\n")[0],
      );
    }
  }

  return { scenario, scenarios };
}

function parseJson(desc, result, t) {
  if (result.code !== 0) {
    t.ok(
      `${desc} exits 0`,
      false,
      `exit ${result.code}: ${result.stderr.trim().slice(0, 140)}`,
    );
    return null;
  }
  t.ok(`${desc} exits 0`, true);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    t.ok(`${desc} prints JSON`, false, String(error?.message ?? error));
    return null;
  }
}

async function stdioSkillsScenario(t) {
  const list = parseJson(
    "skills list",
    await run(["skills", "list", SKILLS_STDIO, "--json"]),
    t,
  );
  if (!list) return;
  t.eq("skills list schema", list.schema, "mcp-inspector/skills-list@1");
  t.eq("skills list server name", list.server?.name, "skills-dice");
  t.eq(
    "skills list returns dice-guide",
    list.skills?.map((skill) => skill.frontmatter?.name),
    ["dice-guide"],
  );
  t.eq(
    "manifest lists SKILL.md and the reference",
    list.skills?.[0]?.resources?.map((resource) => resource.uri),
    [SKILL_URI, REFERENCE_URI],
  );

  const listText = await run(["skills", "list", SKILLS_STDIO, "--pretty"]);
  t.eq("skills list text mode exits 0", listText.code, 0);
  t.match("text mode includes the skill name", listText.stdout, /dice-guide/);
  t.match("text mode includes the skill URI", listText.stdout, /skill:\/\/dice-guide\/SKILL\.md/);

  const got = parseJson(
    "skills get",
    await run(["skills", "get", SKILLS_STDIO, "--uri", SKILL_URI, "--json"]),
    t,
  );
  if (!got) return;
  t.eq("skills get schema", got.schema, "mcp-inspector/skills-get@1");
  t.eq("skills get returns the requested URI", got.uri, SKILL_URI);
  t.eq("skills get returns the skill name", got.skill?.frontmatter?.name, "dice-guide");
  t.eq(
    "skills get returns the resource manifest",
    got.skill?.resources?.map((resource) => resource.uri),
    [SKILL_URI, REFERENCE_URI],
  );

  const directory = parseJson(
    "skills directory root",
    await run(["skills", "directory", SKILLS_STDIO, "--uri", SKILL_ROOT, "--json"]),
    t,
  );
  if (!directory) return;
  t.eq("skills directory schema", directory.schema, "mcp-inspector/skills-directory@1");
  t.eq("skills directory root URI", directory.uri, SKILL_ROOT);
  t.eq(
    "root directory lists the file and references folder",
    directory.resources?.map((resource) => [resource.name, resource.mimeType]),
    [
      ["SKILL.md", "text/markdown"],
      ["references", "inode/directory"],
    ],
  );

  const references = parseJson(
    "skills directory references",
    await run(["skills", "directory", SKILLS_STDIO, "--uri", REFERENCE_DIR, "--json"]),
    t,
  );
  if (!references) return;
  t.eq(
    "references directory lists guide.md",
    references.resources?.map((resource) => resource.uri),
    [REFERENCE_URI],
  );

  const directoryText = await run([
    "skills",
    "directory",
    SKILLS_STDIO,
    "--uri",
    SKILL_ROOT,
    "--pretty",
  ]);
  t.eq("skills directory text mode exits 0", directoryText.code, 0);
  t.match("text mode includes references/", directoryText.stdout, /references\//);
  t.match("text mode includes the directory MIME type", directoryText.stdout, /inode\/directory/);

  const manifest = parseJson(
    "skills read SKILL.md",
    await run(["skills", "read", SKILLS_STDIO, "--uri", SKILL_URI, "--json"]),
    t,
  );
  if (!manifest) return;
  t.eq("skills read schema", manifest.schema, "mcp-inspector/skills-read@1");
  t.eq("SKILL.md is verified", manifest.file?.verified, true);
  t.eq("SKILL.md frontmatter name", manifest.file?.frontmatter?.name, "dice-guide");
  t.match("SKILL.md contains the guide", manifest.file?.text, /# Dice Guide/);
  t.match("SKILL.md body mentions roll_dice", manifest.file?.body, /roll_dice/);

  const reference = parseJson(
    "skills read reference",
    await run([
      "skills",
      "read",
      SKILLS_STDIO,
      "--uri",
      SKILL_URI,
      "--ref",
      "references/guide.md",
      "--json",
    ]),
    t,
  );
  if (!reference) return;
  t.eq("reference is verified", reference.file?.verified, true);
  t.eq("reference URI", reference.file?.uri, REFERENCE_URI);
  t.match("reference contains the guide", reference.file?.text, /Dice guide reference/);

  const pretty = await run(["skills", "read", SKILLS_STDIO, "--uri", SKILL_URI, "--pretty"]);
  t.eq("skills read text mode exits 0", pretty.code, 0);
  t.match("text mode prints SKILL.md", pretty.stdout, /# Dice Guide/);
}

async function httpSkillsScenario(t) {
  const port = await freePort();
  const fixture = await startFixture(
    [SKILLS_HTTP_SERVER, "--port", String(port)],
    /LISTENING/,
  );
  const url = `http://127.0.0.1:${port}/mcp`;

  try {
    const list = parseJson(
      "HTTP skills list",
      await run(["skills", "list", url, "--json"]),
      t,
    );
    if (list) {
      t.eq("HTTP skills list schema", list.schema, "mcp-inspector/skills-list@1");
      t.eq("HTTP server name", list.server?.name, "skills-dice");
      t.eq(
        "HTTP skills list returns dice-guide",
        list.skills?.map((skill) => skill.frontmatter?.name),
        ["dice-guide"],
      );
    }

    const got = parseJson(
      "HTTP skills get",
      await run(["skills", "get", url, "--uri", SKILL_URI, "--json"]),
      t,
    );
    if (got) {
      t.eq("HTTP skills get schema", got.schema, "mcp-inspector/skills-get@1");
      t.eq("HTTP skills get name", got.skill?.frontmatter?.name, "dice-guide");
    }

    const directory = parseJson(
      "HTTP skills directory",
      await run(["skills", "directory", url, "--uri", REFERENCE_DIR, "--json"]),
      t,
    );
    if (directory) {
      t.eq("HTTP directory schema", directory.schema, "mcp-inspector/skills-directory@1");
      t.eq(
        "HTTP directory lists guide.md",
        directory.resources?.map((resource) => resource.uri),
        [REFERENCE_URI],
      );
    }

    const reference = parseJson(
      "HTTP skills read reference",
      await run([
        "skills",
        "read",
        url,
        "--uri",
        SKILL_URI,
        "--ref",
        "references/guide.md",
        "--json",
      ]),
      t,
    );
    if (reference) {
      t.eq("HTTP reference is verified", reference.file?.verified, true);
      t.eq("HTTP reference URI", reference.file?.uri, REFERENCE_URI);
      t.match("HTTP reference contains the guide", reference.file?.text, /Dice guide reference/);
    }
  } finally {
    fixture.child.kill();
  }
}

async function negativeScenario(t) {
  const unlisted = await run([
    "skills",
    "read",
    SKILLS_STDIO,
    "--uri",
    SKILL_URI,
    "--ref",
    "references/missing.md",
    "--json",
  ]);
  t.eq("unlisted reference exits 2", unlisted.code, 2);
  t.match("unlisted reference explains the failure", unlisted.stderr, /is not a file of the skill/);
  t.eq("unlisted reference writes no JSON", unlisted.stdout.trim(), "");

  const missingSkill = await run([
    "skills",
    "get",
    SKILLS_STDIO,
    "--uri",
    "skill://missing/SKILL.md",
    "--json",
  ]);
  t.eq("unknown skill exits 2", missingSkill.code, 2);
  t.match("unknown skill explains the failure", missingSkill.stderr, /No skill is served/);

  const missingDirectory = await run([
    "skills",
    "directory",
    SKILLS_STDIO,
    "--uri",
    "skill://dice-guide/missing/",
    "--json",
  ]);
  t.eq("unknown directory exits 2", missingDirectory.code, 2);
  t.match("unknown directory explains the failure", missingDirectory.stderr, /Unknown directory/);

  const noSkills = parseJson(
    "skills list without the extension",
    await run(["skills", "list", GOOD_DICE_STDIO, "--json"]),
    t,
  );
  if (noSkills) {
    t.eq("server without Skills returns an empty list", noSkills.skills, []);
  }

  const unsupported = await run([
    "skills",
    "directory",
    GOOD_DICE_STDIO,
    "--uri",
    SKILL_ROOT,
    "--json",
  ]);
  t.eq("directory read without the extension exits 2", unsupported.code, 2);
  t.match(
    "directory read explains the unsupported extension",
    unsupported.stderr,
    /does not support the MCP Skills extension/,
  );

  const usage = await run(["skills", "read", SKILLS_STDIO, "--json"]);
  t.eq("missing --uri exits 3", usage.code, 3);
  t.match("missing --uri shows usage", usage.stderr, /Missing --uri/);

  const schema = parseJson(
    "schema skills directory",
    await run(["schema", "skills", "directory"]),
    t,
  );
  if (schema) {
    t.eq(
      "schema names the skills directory document",
      schema.properties?.schema?.const,
      "mcp-inspector/skills-directory@1",
    );
  }
}

async function existingCliScenario(t) {
  const tools = parseJson(
    "tools list",
    await run(["tools", "list", GOOD_DICE_STDIO, "--json"]),
    t,
  );
  if (tools) {
    t.eq("tools list schema", tools.schema, "mcp-inspector/tools-list@1");
    t.eq(
      "tools list returns roll_dice",
      tools.tools?.map((tool) => tool.name),
      ["roll_dice"],
    );
  }

  const check = parseJson(
    "apps check",
    await run(["apps", "check", GOOD_DICE_STDIO, "--json"]),
    t,
  );
  if (check) {
    t.eq("apps check schema", check.schema, "mcp-inspector/apps-check@1");
    t.eq("apps check is clean", check.verdict?.ok, true);
  }
}

const { scenario, scenarios } = makeRunner();
await scenario("STDIO skills commands", stdioSkillsScenario);
await scenario("Streamable HTTP skills commands", httpSkillsScenario);
await scenario("CLI errors, usage and unsupported servers", negativeScenario);
await scenario("Existing CLI commands", existingCliScenario);

const steps = scenarios.flatMap((entry) => entry.steps);
const passed = steps.filter((step) => step.ok).length;
log(`\n[e2e:cli] ${passed}/${steps.length} checks passed across ${scenarios.length} scenarios`);
if (passed !== steps.length) {
  process.exitCode = 1;
}
