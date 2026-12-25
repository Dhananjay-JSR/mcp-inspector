import * as assert from "assert";
import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { chromium } from "playwright-core";

const repo = path.resolve(__dirname, "../..");
const cli = path.join(repo, "packages/cli/dist/cli.js");

function run(
	args: string[],
	env: Record<string, string> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((resolve) => {
		execFile(
			"node",
			[cli, ...args],
			{ cwd: repo, env: { ...process.env, ...env } },
			(error, stdout, stderr) => {
			const code =
				error && typeof (error as { code?: unknown }).code === "number"
					? ((error as { code: number }).code)
					: error
						? 1
						: 0;
				resolve({ code, stdout, stderr });
			},
		);
	});
}

function historyFile(label: string): string {
	return path.join(
		fs.mkdtempSync(path.join(os.tmpdir(), `mcp-inspector-history-${label}-`)),
		"executions.json",
	);
}

function toolCalls(timelinePath: string): number {
	const events = fs
		.readFileSync(timelinePath, "utf8")
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line));
	return events.filter(
		(event) =>
			event.channel === "server" &&
			event.dir === "out" &&
			event.msg?.method === "tools/call",
	).length;
}

suite("CLI", () => {
	test("good-dice exits 0 with the documented envelope", async function () {
		this.timeout(30000);
		const result = await run(["apps", "check", "stdio:node fixtures/good-dice/server.mjs", "--json"]);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/apps-check@1");
		assert.strictEqual(output.verdict.ok, true);
		assert.deepStrictEqual(output.findings, []);
	});

	test("an error finding exits 1", async function () {
		this.timeout(30000);
		const result = await run(["apps", "check", "stdio:node fixtures/wrong-mime/server.mjs", "--json"]);

		assert.strictEqual(result.code, 1, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.verdict.stoppedAt, "resources/read");
		assert.deepStrictEqual(
			output.findings.map((finding: { id: string }) => finding.id),
			["APP004"],
		);
	});

	test("--call-tools reaches the result checks", async function () {
		this.timeout(30000);
		const result = await run([
			"apps",
			"check",
			"stdio:node fixtures/meta-in-structured/server.mjs",
			"--call-tools",
			"--json",
		]);

		assert.strictEqual(result.code, 1, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.deepStrictEqual(
			output.findings.map((finding: { id: string }) => finding.id),
			["APP006"],
		);
	});

	test("an unreachable server exits 2", async function () {
		this.timeout(30000);
		const result = await run([
			"apps",
			"check",
			"stdio:node does-not-exist.mjs",
			"--json",
		]);

		assert.strictEqual(result.code, 2);
	});

	test("an unknown command exits 3", async function () {
		const result = await run(["nope"]);

		assert.strictEqual(result.code, 3);
	});

	test("--help --json describes the commands", async function () {
		const result = await run(["--help", "--json"]);

		assert.strictEqual(result.code, 0);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/help@1");
		assert.ok(Array.isArray(output.commands));
	});

	test("schema documents a command output", async function () {
		const result = await run(["schema", "apps", "check"]);

		assert.strictEqual(result.code, 0);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/apps-check@1");
	});

	test("skills list returns the fixture skills", async function () {
		this.timeout(30000);
		const result = await run([
			"skills",
			"list",
			"stdio:node fixtures/skills-dice/server.mjs",
			"--json",
		]);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/skills-list@1");
		assert.strictEqual(output.skills.length, 1);
		assert.strictEqual(output.skills[0].uri, "skill://dice-guide/SKILL.md");
		assert.strictEqual(output.skills[0].frontmatter.name, "dice-guide");
	});

	test("skills get fetches one skill entry", async function () {
		this.timeout(30000);
		const result = await run([
			"skills",
			"get",
			"stdio:node fixtures/skills-dice/server.mjs",
			"--uri",
			"skill://dice-guide/SKILL.md",
			"--json",
		]);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/skills-get@1");
		assert.strictEqual(output.uri, "skill://dice-guide/SKILL.md");
		assert.strictEqual(output.skill.frontmatter.name, "dice-guide");
		assert.deepStrictEqual(
			output.skill.resources.map((resource: { uri: string }) => resource.uri),
			[
				"skill://dice-guide/SKILL.md",
				"skill://dice-guide/references/guide.md",
			],
		);
	});

	test("skills directory lists a skill directory", async function () {
		this.timeout(30000);
		const result = await run([
			"skills",
			"directory",
			"stdio:node fixtures/skills-dice/server.mjs",
			"--uri",
			"skill://dice-guide/",
			"--json",
		]);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/skills-directory@1");
		assert.strictEqual(output.uri, "skill://dice-guide/");
		assert.deepStrictEqual(
			output.resources.map((resource: { name: string; mimeType: string }) => [
				resource.name,
				resource.mimeType,
			]),
			[
				["SKILL.md", "text/markdown"],
				["references", "inode/directory"],
			],
		);

		const references = await run([
			"skills",
			"directory",
			"stdio:node fixtures/skills-dice/server.mjs",
			"--uri",
			"skill://dice-guide/references/",
			"--json",
		]);
		assert.strictEqual(references.code, 0, references.stderr);
		const refOutput = JSON.parse(references.stdout);
		assert.deepStrictEqual(
			refOutput.resources.map((resource: { uri: string }) => resource.uri),
			["skill://dice-guide/references/guide.md"],
		);
	});

	test("skills read verifies SKILL.md and a reference file", async function () {
		this.timeout(30000);
		const manifest = await run([
			"skills",
			"read",
			"stdio:node fixtures/skills-dice/server.mjs",
			"--uri",
			"skill://dice-guide/SKILL.md",
			"--json",
		]);

		assert.strictEqual(manifest.code, 0, manifest.stderr);
		const output = JSON.parse(manifest.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/skills-read@1");
		assert.strictEqual(output.file.verified, true);
		assert.match(output.file.text, /# Dice Guide/);
		assert.strictEqual(output.file.frontmatter.name, "dice-guide");

		const reference = await run([
			"skills",
			"read",
			"stdio:node fixtures/skills-dice/server.mjs",
			"--uri",
			"skill://dice-guide/SKILL.md",
			"--ref",
			"references/guide.md",
			"--json",
		]);

		assert.strictEqual(reference.code, 0, reference.stderr);
		const refOutput = JSON.parse(reference.stdout);
		assert.strictEqual(refOutput.file.verified, true);
		assert.strictEqual(refOutput.file.uri, "skill://dice-guide/references/guide.md");
		assert.match(refOutput.file.text, /Dice guide reference/);
	});

	test("tools list returns the fixture tools", async function () {
		this.timeout(30000);
		const result = await run(["tools", "list", "stdio:node fixtures/good-dice/server.mjs", "--json"]);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/tools-list@1");
		assert.deepStrictEqual(output.tools.map((tool: { name: string }) => tool.name), ["roll_dice"]);
	});
});

let browserAvailable = false;

suiteSetup(async function () {
	this.timeout(30000);
	try {
		const browser = await chromium.launch({ headless: true });
		browserAvailable = true;
		await browser.close();
	} catch {
		browserAvailable = false;
	}
});

function outputDir(name: string): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), `mcp-inspector-${name}-`));
}

suite("CLI render", () => {
	test("renders good-dice and writes the screenshot", async function () {
		this.timeout(60000);
		if (!browserAvailable) {
			this.skip();
		}

		const out = outputDir("good");
		const result = await run(
			[
				"apps",
				"render",
				"stdio:node fixtures/good-dice/server.mjs",
				"--run",
				"--yes",
				"--args",
				'{"sides":6}',
				"--out",
				out,
				"--json",
			],
			{ MCP_INSPECTOR_HISTORY: historyFile("good") },
		);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.schema, "mcp-inspector/apps-render@1");
		assert.ok(output.height > 0, "the View should report a height");
		assert.deepStrictEqual(output.findings, []);
		assert.ok(output.execution, "run & render should return its execution");
		assert.strictEqual(toolCalls(output.files.timeline), 1);
		assert.ok(fs.statSync(output.files.screenshot).size > 0);
		assert.ok(fs.existsSync(output.files.timeline));
		assert.ok(fs.existsSync(output.files.findings));
	});

	test("zero-height-view reports VIEW004", async function () {
		this.timeout(60000);
		if (!browserAvailable) {
			this.skip();
		}

		const out = outputDir("height");
		const result = await run([
			"apps",
			"render",
			"stdio:node fixtures/zero-height-view/server.mjs",
			"--out",
			out,
			"--json",
		]);

		assert.strictEqual(result.code, 1, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.deepStrictEqual(
			output.findings.map((finding: { id: string }) => finding.id),
			["VIEW004"],
		);
	});

	test("no-initialized reports VIEW003", async function () {
		this.timeout(60000);
		if (!browserAvailable) {
			this.skip();
		}

		const out = outputDir("initialized");
		const result = await run([
			"apps",
			"render",
			"stdio:node fixtures/no-initialized/server.mjs",
			"--out",
			out,
			"--json",
		]);

		assert.strictEqual(result.code, 1, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.ok(
			output.findings.some((finding: { id: string }) => finding.id === "VIEW003"),
			JSON.stringify(output.findings.map((finding: { id: string }) => finding.id)),
		);
	});

	test("blocked-script reports VIEW007", async function () {
		this.timeout(60000);
		if (!browserAvailable) {
			this.skip();
		}

		const out = outputDir("csp");
		const result = await run([
			"apps",
			"render",
			"stdio:node fixtures/blocked-script/server.mjs",
			"--out",
			out,
			"--json",
		]);

		assert.strictEqual(result.code, 1, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.ok(
			output.findings.some((finding: { id: string }) => finding.id === "VIEW007"),
			JSON.stringify(output.findings.map((finding: { id: string }) => finding.id)),
		);
	});
});

suite("CLI render context", () => {
	test("render without execution does not call a tool", async function () {
		this.timeout(60000);
		if (!browserAvailable) {
			this.skip();
		}

		const out = outputDir("no-exec");
		const result = await run(
			[
				"apps",
				"render",
				"stdio:node fixtures/good-dice/server.mjs",
				"--out",
				out,
				"--json",
			],
			{ MCP_INSPECTOR_HISTORY: historyFile("no-exec") },
		);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.execution, null);
		assert.strictEqual(toolCalls(output.files.timeline), 0);
	});

	test("a previous execution can be reused without calling the tool", async function () {
		this.timeout(60000);
		if (!browserAvailable) {
			this.skip();
		}

		const history = historyFile("reuse");
		const call = await run(
			[
				"tools",
				"call",
				"stdio:node fixtures/good-dice/server.mjs",
				"--tool",
				"roll_dice",
				"--args",
				'{"sides":6}',
				"--json",
			],
			{ MCP_INSPECTOR_HISTORY: history },
		);
		assert.strictEqual(call.code, 0, call.stderr);
		const executionId = JSON.parse(call.stdout).executionId;
		assert.ok(executionId);

		const out = outputDir("reuse");
		const result = await run(
			[
				"apps",
				"render",
				"stdio:node fixtures/good-dice/server.mjs",
				"--execution",
				executionId,
				"--out",
				out,
				"--json",
			],
			{ MCP_INSPECTOR_HISTORY: history },
		);

		assert.strictEqual(result.code, 0, result.stderr);
		const output = JSON.parse(result.stdout);
		assert.strictEqual(output.execution.id, executionId);
		assert.strictEqual(toolCalls(output.files.timeline), 0);

		for (const mode of ["--latest", "--random"]) {
			const selected = await run(
				[
					"apps",
					"render",
					"stdio:node fixtures/good-dice/server.mjs",
					mode,
					"--out",
					outputDir("reuse-" + mode.slice(2)),
					"--json",
				],
				{ MCP_INSPECTOR_HISTORY: history },
			);
			assert.strictEqual(selected.code, 0, selected.stderr);
			const selectedOutput = JSON.parse(selected.stdout);
			assert.strictEqual(selectedOutput.execution.id, executionId);
			assert.strictEqual(toolCalls(selectedOutput.files.timeline), 0);
		}

		const listed = await run(
			["executions", "list", "stdio:node fixtures/good-dice/server.mjs", "--json"],
			{ MCP_INSPECTOR_HISTORY: history },
		);
		assert.strictEqual(listed.code, 0, listed.stderr);
		assert.strictEqual(JSON.parse(listed.stdout).executions.length, 1);
	});

	test("--run without --yes fails in a non-interactive terminal", async function () {
		this.timeout(30000);
		const result = await run(
			[
				"apps",
				"render",
				"stdio:node fixtures/good-dice/server.mjs",
				"--run",
				"--json",
			],
			{ MCP_INSPECTOR_HISTORY: historyFile("confirm") },
		);

		assert.strictEqual(result.code, 3);
		assert.match(result.stderr, /--yes/);
	});
});
