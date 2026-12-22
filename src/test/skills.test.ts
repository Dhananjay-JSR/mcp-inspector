import * as assert from "assert";
import * as path from "path";
import { MCPClient } from "../transport/MCPTransport";

const fixture = (name: string) =>
	path.resolve(__dirname, "../../fixtures", name, "server.mjs");

suite("MCP Skills", () => {
	test("lists and verifies skills over stdio", async function () {
		this.timeout(20000);
		const client = new MCPClient();

		try {
			const connection = await client.connectToStdio("node", fixture("skills-dice"));
			assert.strictEqual(connection.success, true, connection.error);
			assert.strictEqual(connection.skillsError, undefined);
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

	test("servers without the extension report no skills", async function () {
		this.timeout(20000);
		const client = new MCPClient();

		try {
			const connection = await client.connectToStdio("node", fixture("good-dice"));
			assert.strictEqual(connection.success, true, connection.error);
			assert.deepStrictEqual(connection.skills, []);
			assert.strictEqual(connection.skillsError, undefined);
		} finally {
			await client.disconnect();
		}
	});

	test("readSkill reports when not connected", async () => {
		const client = new MCPClient();
		const result = await client.readSkill("skill://dice-guide/SKILL.md");
		assert.strictEqual(result.success, false);
		assert.strictEqual(result.error, "Not connected to any transport");
	});
});
