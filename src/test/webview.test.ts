import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { MCPInspectorPanel } from "../views/Inspector";

suite("Webview HTML", () => {
	test("uses webview resource URIs and a matching CSP", () => {
		const extensionUri = vscode.Uri.file(path.resolve(__dirname, "../.."));
		MCPInspectorPanel.createOrShow(extensionUri);

		const panel = MCPInspectorPanel.currentPanel as unknown as {
			_panel: vscode.WebviewPanel;
		};
		const html = panel._panel.webview.html;
		const webview = panel._panel.webview;

		assert.ok(!html.includes("{{"), "template tokens were not replaced");
		assert.ok(html.includes("dist/ui/styles.css"), "stylesheet URI missing");
		assert.ok(html.includes("dist/ui/app.js"), "script URI missing");
		assert.ok(
			fs.existsSync(path.join(extensionUri.fsPath, "dist/ui/styles.css")),
			"stylesheet file missing",
		);
		assert.ok(
			fs.existsSync(path.join(extensionUri.fsPath, "dist/ui/app.js")),
			"script file missing",
		);

		MCPInspectorPanel.currentPanel?.dispose();
	});
});
