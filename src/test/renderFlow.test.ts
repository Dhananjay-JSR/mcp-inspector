import * as assert from "assert";
import * as path from "path";
import * as vscode from "vscode";
import { MCPInspectorPanel } from "../views/Inspector";
import { MCPAppViewPanel } from "../views/AppView";

const repo = path.resolve(__dirname, "../..");
const fixture = path.join(repo, "fixtures/good-dice/server.mjs");
const uiUri = "ui://dice/view.html";

interface PanelInternals {
	_panel: vscode.WebviewPanel;
	_mcpClient: {
		getRecording(): {
			events: Array<{ dir: string; msg: { method?: string } }>;
		};
	} | null;
	handleStdioConnection(data: unknown): Promise<void>;
	handleRenderApp(uri: string, target: string, executionId?: string): Promise<void>;
	handleToolExecution(payload: unknown): Promise<void>;
	handleViewRequest(
		webview: vscode.Webview,
		data: { id: number; method: string; params: Record<string, unknown> },
	): Promise<void>;
	handleMCPDisconnect(): Promise<void>;
	dispose(): void;
}

function toolCalls(panel: PanelInternals): number {
	const recording = panel._mcpClient?.getRecording();
	return (recording?.events ?? []).filter(
		(event) => event.dir === "out" && event.msg?.method === "tools/call",
	).length;
}

suite("Render / execution separation", () => {
	test("render does not execute, run & render executes once", async function () {
		this.timeout(30000);

		MCPInspectorPanel.currentPanel?.dispose();
		MCPInspectorPanel.createOrShow(vscode.Uri.file(repo));

		const panel = MCPInspectorPanel.currentPanel as unknown as PanelInternals;
		assert.ok(panel, "the inspector panel was not created");

		const messages: Array<{ command: string; data: any }> = [];
		const webview = panel._panel.webview as unknown as {
			postMessage(message: { command: string; data: any }): Promise<boolean>;
		};
		webview.postMessage = async (message) => {
			messages.push(message);
			return true;
		};

		try {
			await panel.handleStdioConnection({
				command: "node",
				args: fixture,
			});
			// The connect handler starts the preflight check in the background.
			await new Promise((resolve) => setTimeout(resolve, 400));

			assert.strictEqual(toolCalls(panel), 0, "connect must not call a tool");

			await panel.handleRenderApp(uiUri, "inline");
			assert.strictEqual(toolCalls(panel), 0, "render must not call a tool");

			const renderedWithoutContext = messages
				.filter((message) => message.command === "appsRender")
				.at(-1);
			assert.ok(renderedWithoutContext, "render did not reach the webview");
			assert.strictEqual(
				renderedWithoutContext.data.execution,
				null,
				"render without a context must send no execution",
			);

			await panel.handleToolExecution({
				toolName: "roll_dice",
				mode: "raw",
				text: "{}",
				render: true,
				target: "inline",
			});

			assert.strictEqual(
				toolCalls(panel),
				1,
				"run & render must call the tool exactly once",
			);

			const renderedWithContext = messages
				.filter((message) => message.command === "appsRender")
				.at(-1);
			assert.ok(renderedWithContext, "run & render did not render the App");
			assert.strictEqual(renderedWithContext.data.execution.toolName, "roll_dice");
			assert.strictEqual(renderedWithContext.data.execution.status, "success");

			const execution = renderedWithContext.data.execution;
			await panel.handleRenderApp(uiUri, "inline", execution.id);
			assert.strictEqual(
				toolCalls(panel),
				1,
				"rendering a previous execution must not call the tool again",
			);

			const renderedPrevious = messages
				.filter((message) => message.command === "appsRender")
				.at(-1);
			assert.ok(renderedPrevious, "the previous execution was not rendered");
			assert.strictEqual(renderedPrevious.data.execution.id, execution.id);

			const recording = panel._mcpClient?.getRecording()?.events ?? [];
			assert.ok(
				recording.some((event) => event.msg?.method === "tools/call"),
				"the recording should include the actual tools/call",
			);
			assert.ok(
				recording.some((event) => event.msg?.method === "resources/read"),
				"the recording should include the actual resources/read",
			);
		} finally {
			await panel.handleMCPDisconnect();
			panel.dispose();
		}
	});
});

suite("App CSP routing", () => {
	test("an App with external resources opens beside", async function () {
		this.timeout(30000);

		MCPInspectorPanel.currentPanel?.dispose();
		MCPInspectorPanel.createOrShow(vscode.Uri.file(repo));

		const panel = MCPInspectorPanel.currentPanel as unknown as PanelInternals;
		assert.ok(panel, "the inspector panel was not created");

		const messages: Array<{ command: string; data: any }> = [];
		const webview = panel._panel.webview as unknown as {
			postMessage(message: { command: string; data: any }): Promise<boolean>;
		};
		webview.postMessage = async (message) => {
			messages.push(message);
			return true;
		};

		const panelClass = MCPAppViewPanel as unknown as {
			show: (...args: unknown[]) => unknown;
		};
		const originalShow = panelClass.show;
		let shown: unknown[] | undefined;
		panelClass.show = (...args) => {
			shown = args;
			return { dispose() {} };
		};

		try {
			await panel.handleStdioConnection({
				command: "node",
				args: path.join(repo, "fixtures/cdn-script/server.mjs"),
			});
			await new Promise((resolve) => setTimeout(resolve, 400));

			await panel.handleRenderApp(uiUri, "inline");

			assert.ok(shown, "an App with external resources should open beside");
			assert.deepStrictEqual(shown[3], { resourceDomains: ["https://esm.sh"] });

			const status = messages
				.filter((message) => message.command === "appsStatus")
				.at(-1);
			assert.match(status?.data.phase ?? "", /external resources/);
		} finally {
			panelClass.show = originalShow;
			await panel.handleMCPDisconnect();
			panel.dispose();
		}
	});
});

suite("View tool permissions", () => {
	test("rejects a model-only tool from a View", async function () {
		this.timeout(30000);

		MCPInspectorPanel.currentPanel?.dispose();
		MCPInspectorPanel.createOrShow(vscode.Uri.file(repo));

		const panel = MCPInspectorPanel.currentPanel as unknown as PanelInternals;
		assert.ok(panel, "the inspector panel was not created");

		const messages: Array<{ command: string; data: any }> = [];
		const webview = panel._panel.webview as unknown as vscode.Webview;
		(webview as unknown as {
			postMessage(message: { command: string; data: any }): Promise<boolean>;
		}).postMessage = async (message) => {
			messages.push(message);
			return true;
		};

		try {
			await panel.handleStdioConnection({
				command: "node",
				args: path.join(repo, "fixtures/model-only/server.mjs"),
			});
			await new Promise((resolve) => setTimeout(resolve, 300));

			await panel.handleViewRequest(webview, {
				id: 99,
				method: "tools/call",
				params: { name: "roll_dice", arguments: {} },
			});

			assert.strictEqual(toolCalls(panel), 0, "the tool must not run");

			const response = messages
				.filter((message) => message.command === "viewResponse")
				.at(-1);
			assert.ok(response, "the View request was not answered");
			assert.match(response.data.error.message, /not visible to apps/);
		} finally {
			await panel.handleMCPDisconnect();
			panel.dispose();
		}
	});
});
