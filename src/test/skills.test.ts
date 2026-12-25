import * as assert from "assert";
import * as path from "path";
import { MCPClient } from "../transport/MCPTransport";

const fixture = (name: string) =>
	path.resolve(__dirname, "../../fixtures", name, "server.mjs");

const successfulMethods = (client: MCPClient) =>
	client
		.getRecording()
		.events.filter(
			(event) => event.channel === "server" && event.dir === "out",
		)
		.map((event) => (event.msg as { method?: string }).method)
		.filter((method): method is string => typeof method === "string");

suite("MCP Skills", () => {
	test("lists and verifies skills over stdio", async function () {
		this.timeout(20000);
		const client = new MCPClient();

		try {
			const connection = await client.connectToStdio("node", fixture("skills-dice"));
			assert.strictEqual(connection.success, true, connection.error);
			assert.strictEqual(connection.skillsError, undefined);
			assert.strictEqual(connection.skillsDirectoryRead, true);
			assert.ok(connection.skills, "the connection should report skills");

			const skill = connection.skills!.find(
				(entry) => entry.frontmatter.name === "dice-guide",
			);
			assert.ok(skill, "dice-guide should be listed");
			assert.strictEqual(skill.uri, "skill://dice-guide/SKILL.md");
			assert.ok(Array.isArray(skill.resources), "resources should be listed");
			assert.deepStrictEqual(
				skill.resources.map((resource) => resource.uri),
				[
					"skill://dice-guide/SKILL.md",
					"skill://dice-guide/references/guide.md",
				],
			);

			const manifest = await client.readSkill(skill.uri);
			assert.strictEqual(manifest.success, true, manifest.error);
			assert.strictEqual(manifest.file?.verified, true);
			assert.strictEqual(manifest.file?.frontmatter?.name, "dice-guide");
			assert.match(manifest.file?.text ?? "", /# Dice Guide/);
			assert.match(manifest.file?.body ?? "", /roll_dice/);

			const reference = await client.readSkill(skill.uri, "references/guide.md");
			assert.strictEqual(reference.success, true, reference.error);
			assert.strictEqual(reference.file?.verified, true);
			assert.strictEqual(
				reference.file?.uri,
				"skill://dice-guide/references/guide.md",
			);
			assert.match(reference.file?.text ?? "", /Dice guide reference/);

			const missing = await client.readSkill(skill.uri, "references/missing.md");
			assert.strictEqual(missing.success, false);
			assert.ok(missing.error, "an unlisted file should fail");

			const methods = successfulMethods(client);
			assert.ok(methods.includes("skills/get"), "reading a skill gets its entry");
			assert.ok(methods.includes("resources/read"), "reading a skill reads its file");
		} finally {
			await client.disconnect();
		}
	});

	test("reads skill directories over stdio", async function () {
		this.timeout(20000);
		const client = new MCPClient();

		try {
			const connection = await client.connectToStdio("node", fixture("skills-dice"));
			assert.strictEqual(connection.success, true, connection.error);

			const root = await client.readSkillDirectory("skill://dice-guide/");
			assert.strictEqual(root.success, true, root.error);
			assert.strictEqual(root.uri, "skill://dice-guide/");
			assert.deepStrictEqual(
				root.resources?.map((resource) => ({
					uri: resource.uri,
					name: resource.name,
					mimeType: resource.mimeType,
				})),
				[
					{
						uri: "skill://dice-guide/SKILL.md",
						name: "SKILL.md",
						mimeType: "text/markdown",
					},
					{
						uri: "skill://dice-guide/references/",
						name: "references",
						mimeType: "inode/directory",
					},
				],
			);

			const references = await client.readSkillDirectory("skill://dice-guide/references/");
			assert.strictEqual(references.success, true, references.error);
			assert.deepStrictEqual(
				references.resources?.map((resource) => resource.uri),
				["skill://dice-guide/references/guide.md"],
			);

			const missing = await client.readSkillDirectory("skill://dice-guide/missing/");
			assert.strictEqual(missing.success, false);
			assert.ok(missing.error, "an unknown directory should fail");

			assert.ok(
				successfulMethods(client).includes("resources/directory/read"),
			);
		} finally {
			await client.disconnect();
		}
	});

	test("refreshSkills re-lists skills on the live connection", async function () {
		this.timeout(20000);
		const client = new MCPClient();

		try {
			const connection = await client.connectToStdio("node", fixture("skills-dice"));
			assert.strictEqual(connection.success, true, connection.error);

			const skills = await client.refreshSkills();
			assert.deepStrictEqual(
				skills.map((skill) => skill.frontmatter.name),
				["dice-guide"],
			);
		} finally {
			await client.disconnect();
		}
	});

	test("servers without the extension report no skills or directories", async function () {
		this.timeout(20000);
		const client = new MCPClient();

		try {
			const connection = await client.connectToStdio("node", fixture("good-dice"));
			assert.strictEqual(connection.success, true, connection.error);
			assert.deepStrictEqual(connection.skills, []);
			assert.strictEqual(connection.skillsDirectoryRead, false);
			assert.strictEqual(connection.skillsError, undefined);

			const directory = await client.readSkillDirectory("skill://dice-guide/");
			assert.strictEqual(directory.success, false);
			assert.match(directory.error ?? "", /does not support the MCP Skills extension/);
		} finally {
			await client.disconnect();
		}
	});

	test("readSkill and readSkillDirectory report when not connected", async () => {
		const client = new MCPClient();
		const file = await client.readSkill("skill://dice-guide/SKILL.md");
		assert.strictEqual(file.success, false);
		assert.strictEqual(file.error, "Not connected to any transport");

		const directory = await client.readSkillDirectory("skill://dice-guide/");
		assert.strictEqual(directory.success, false);
		assert.strictEqual(directory.error, "Not connected to any transport");
	});
});
