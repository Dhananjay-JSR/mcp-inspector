import * as vscode from "vscode";
import type { TimelineEvent } from "@dhananjay-jsr/mcp-inspector-core";
import { appWebviewCsp } from "./appCsp";
import { appViewTemplate } from "./appViewTemplate.generated";

export type ViewRequestHandler = (
	webview: vscode.Webview,
	data: { id?: number; method?: string; params?: unknown },
) => Promise<void>;

export type ViewEventHandler = (event: TimelineEvent) => void;

/**
 * A dedicated editor panel for one MCP App View. It can sit beside the
 * inspector, keeps its own webview, and forwards View requests to the same
 * MCP client the inspector owns.
 */
export class MCPAppViewPanel {
	public static current: MCPAppViewPanel | undefined;

	private readonly _panel: vscode.WebviewPanel;
	private readonly _extensionUri: vscode.Uri;
	private readonly _onRequest: ViewRequestHandler;
	private readonly _onViewEvent: ViewEventHandler;
	private readonly _disposables: vscode.Disposable[] = [];
	private _lastPayload: unknown;
	private _cspKey: string;

	private constructor(
		panel: vscode.WebviewPanel,
		extensionUri: vscode.Uri,
		csp: unknown,
		onRequest: ViewRequestHandler,
		onViewEvent: ViewEventHandler,
	) {
		this._panel = panel;
		this._extensionUri = extensionUri;
		this._onRequest = onRequest;
		this._onViewEvent = onViewEvent;
		this._cspKey = JSON.stringify(csp ?? null);

		this._panel.webview.html = this._html(csp);

		this._panel.webview.onDidReceiveMessage(
			async (message) => {
				if (message.command === "ready") {
					if (this._lastPayload !== undefined) {
						this.post(this._lastPayload);
					}
					return;
				}
				if (message.command === "viewRequest") {
					await this._onRequest(this._panel.webview, message.data);
					return;
				}
				if (message.command === "viewEvent") {
					this._onViewEvent(message.data as TimelineEvent);
				}
			},
			null,
			this._disposables,
		);

		this._panel.onDidDispose(
			() => {
				if (MCPAppViewPanel.current === this) {
					MCPAppViewPanel.current = undefined;
				}
				while (this._disposables.length) {
					this._disposables.pop()?.dispose();
				}
			},
			null,
			this._disposables,
		);
	}

	public static show(
		extensionUri: vscode.Uri,
		title: string,
		payload: unknown,
		csp: unknown,
		onRequest: ViewRequestHandler,
		onViewEvent: ViewEventHandler,
	): MCPAppViewPanel {
		if (MCPAppViewPanel.current) {
			const current = MCPAppViewPanel.current;
			current._panel.title = title;
			current._panel.reveal(vscode.ViewColumn.Beside, true);

			const cspKey = JSON.stringify(csp ?? null);
			if (current._cspKey !== cspKey) {
				// The webview policy is fixed when the document is created, so
				// rebuild it before posting the next App.
				current._cspKey = cspKey;
				current._lastPayload = payload;
				current._panel.webview.html = current._html(csp);
			} else {
				current.post(payload);
			}
			return current;
		}

		const panel = vscode.window.createWebviewPanel(
			"mcpInspector.appView",
			title,
			{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: [extensionUri],
			},
		);

		const instance = new MCPAppViewPanel(panel, extensionUri, csp, onRequest, onViewEvent);
		MCPAppViewPanel.current = instance;
		// The webview sends "ready" after its script is listening; post then.
		instance._lastPayload = payload;
		return instance;
	}

	public post(payload: unknown): void {
		this._lastPayload = payload;
		void this._panel.webview.postMessage({ command: "appsRender", data: payload });
	}

	public dispose(): void {
		if (MCPAppViewPanel.current === this) {
			MCPAppViewPanel.current = undefined;
		}
		this._panel.dispose();
	}

	private _html(csp: unknown): string {
		const asset = (name: string) =>
			this._panel.webview
				.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, "dist", "ui", name))
				.toString();

		return appViewTemplate
			.replace(/\{\{APP_CSP\}\}/g, appWebviewCsp(this._panel.webview.cspSource, csp))
			.replace(/\{\{STYLE_URI\}\}/g, asset("styles.css"))
			.replace(/\{\{APP_URI\}\}/g, asset("app-view.js"));
	}
}
