import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

const repo = path.resolve(__dirname, "../..");

function inlineHandlers(html: string): string[] {
	const names = new Set<string>();
	const attributes = /\bon(?:click|change|input|submit|keydown|keyup)\s*=\s*"([^"]*)"/g;
	const ignored = new Set([
		"return",
		"if",
		"else",
		"this",
		"window",
		"document",
		"event",
		"false",
		"true",
	]);

	for (const match of html.matchAll(attributes)) {
		for (const call of match[1].matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
			if (!ignored.has(call[1])) {
				names.add(call[1]);
			}
		}
	}

	return Array.from(names);
}

function windowGlobals(source: string): Set<string> {
	const marker = "Object.assign(window, {";
	const start = source.indexOf(marker);
	const end = source.indexOf("});", start);
	assert.ok(start >= 0 && end > start, "window globals block was not found");

	return new Set(
		source
			.slice(start + marker.length, end)
			.split(",")
			.map((entry) => entry.trim())
			.filter((entry) => /^[A-Za-z_$][\w$]*$/.test(entry)),
	);
}

suite("Webview inline handlers", () => {
	test("every inline handler is exported on window", () => {
		const html = fs.readFileSync(path.join(repo, "packages/ui/index.html"), "utf8");
		const script = fs.readFileSync(path.join(repo, "packages/ui/app.js"), "utf8");
		const globals = windowGlobals(script);
		const missing = inlineHandlers(html).filter((name) => !globals.has(name));

		assert.deepStrictEqual(
			missing,
			[],
			`inline handlers missing from Object.assign(window, …): ${missing.join(", ")}`,
		);
	});
});
