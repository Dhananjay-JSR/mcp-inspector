import * as vscode from 'vscode';
import { MCPClient } from '../transport/MCPTransport';
import { vscodeNotifier } from '../transport/vscodeNotifier';
import { clientInfo } from '../transport/clientInfo';
import { ExecutionStore } from '@dhananjay-jsr/mcp-inspector-core';
import type { ExecutionSource, TimelineEvent, Tool, ToolExecution, ToolResult } from '@dhananjay-jsr/mcp-inspector-core';
import { normalizeTlsConfig, readTlsConfig, saveTlsConfig } from '../transport/tlsSettings';
import { buildToolArguments, buildToolFields, parseRawArguments } from '@dhananjay-jsr/mcp-inspector-core';
import type { ToolField } from '@dhananjay-jsr/mcp-inspector-core';
import { uiTemplate } from './uiTemplate.generated';
import { MCPAppViewPanel } from './AppView';
import { hasCspDomains } from './appCsp';

const RELAY_BASE_URL = 'https://mcp-relay.dhananjaay.dev';
const RELAY_REPO_URL = 'https://github.com/Dhananjay-JSR/mcp-inspector-relay';

function uiUriOf(tool: Tool): string | undefined {
	const meta = tool._meta as
		| { ui?: { resourceUri?: string; csp?: unknown }; 'ui/resourceUri'?: string }
		| undefined;
	return meta?.ui?.resourceUri ?? meta?.['ui/resourceUri'];
}

export class MCPInspectorPanel {
	public static currentPanel: MCPInspectorPanel | undefined;
	private readonly _panel: vscode.WebviewPanel;
	private readonly _extensionUri: vscode.Uri;
	private _disposables: vscode.Disposable[] = [];
    private _mcpClient: MCPClient | null = null;
    private _tools = new Map<string, Tool>();
    private readonly _executions = new ExecutionStore();
    private _viewEvents: TimelineEvent[] = [];
    private readonly _isWeb: boolean;
    private readonly _secrets?: vscode.SecretStorage;

	private constructor(
		panel: vscode.WebviewPanel,
		extensionUri: vscode.Uri,
		secrets?: vscode.SecretStorage,
	) {
		this._panel = panel;
		this._extensionUri = extensionUri;
		this._isWeb = vscode.env.uiKind === vscode.UIKind.Web;
		this._secrets = secrets;

		this._panel.webview.html = this._getRenderer(this._panel.webview, this._extensionUri);

		// Listen for when the panel is disposed
		// This happens when the user closes the panel or when the panel is closed programmatically
		this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

		// Handle messages from the webview
		this._panel.webview.onDidReceiveMessage(
			async message => {
				switch (message.command) {
					case 'connect':
						const connectionData = message.data;
						if (connectionData.transport === 'stdio') {
							await this.handleStdioConnection(connectionData);
						} else if (connectionData.transport === 'remote') {
							await this.handleRemoteConnection(connectionData);
						}
                        break;
                    case 'disconnect':
						await this.handleMCPDisconnect();
                        break;
                    case 'checkApps':
                        await this.handleAppsCheck();
                        break;
                    case 'refresh':
                        await this.handleRefresh();
                        break;
                    case 'renderApp':
                        await this.handleRenderApp(
                            message.data?.uri,
                            message.data?.target === 'beside' ? 'beside' : 'inline',
                            message.data?.executionId,
                        );
                        break;
                    case 'readSkill':
                        await this.handleReadSkill(message.data);
                        break;
                    case 'readSkillDirectory':
                        await this.handleReadSkillDirectory(message.data);
                        break;
                    case 'viewEvent':
                        this.recordViewEvent(message.data);
                        break;
                    case 'getExecutions':
                        this.postExecutions();
                        break;
                    case 'getProtocol':
                        void this.postProtocol();
                        break;
                    case 'viewRequest':
                        await this.handleViewRequest(this._panel.webview, message.data);
                        break;
                    case 'executeTool':
                        await this.handleToolExecution(message.data);
                        break;
                    case 'pickCommand':
                        await this.handlePickCommand();
                        break;
                    case 'copyToClipboard':
                        await vscode.env.clipboard.writeText(message.data?.text ?? '');
                        break;
                    case 'openSettings':
                        await this.handleOpenSettings(message.data?.kind);
                        break;
                    case 'openRelayRepo':
                        await vscode.env.openExternal(vscode.Uri.parse(RELAY_REPO_URL));
                        break;
                    case 'ready':
                        await this.postTlsConfig();
                        break;
                    case 'pickTlsFile':
                        await this.handlePickTlsFile(message.data?.field);
                        break;
                    case 'saveTlsConfig':
                        if (!this._isWeb) {
                            await saveTlsConfig(normalizeTlsConfig(message.data));
                        }
                        break;
				}
			},
			null,
			this._disposables
		);

		if (!this._isWeb) {
			vscode.workspace.onDidChangeConfiguration(
				(event) => {
					if (event.affectsConfiguration('mcp--inspector.tls')) {
						void this.postTlsConfig();
					}
				},
				null,
				this._disposables,
			);
		}
	}

	public static createOrShow(extensionUri: vscode.Uri, secrets?: vscode.SecretStorage) {
		const column = vscode.window.activeTextEditor
			? vscode.window.activeTextEditor.viewColumn
			: undefined;

		// If we already have a panel, show it.
		if (MCPInspectorPanel.currentPanel) {
			MCPInspectorPanel.currentPanel._panel.reveal(column);
			return;
		}

		// Otherwise, create a new panel.
		const panel = vscode.window.createWebviewPanel(
			'mcpInspector',
			'MCP Inspector',
			column || vscode.ViewColumn.One,
			{
				enableScripts: true,
				// Keep the typed URLs, headers, and tool list in memory when the
				// panel is hidden. Secrets are deliberately never written to
				// webview state, so this is what preserves them across tab switches.
				retainContextWhenHidden: true,
				localResourceRoots: [extensionUri]
			}
		);

		MCPInspectorPanel.currentPanel = new MCPInspectorPanel(panel, extensionUri, secrets);
	}

	private _getRenderer(webview: vscode.Webview, extensionUri: vscode.Uri) {
		const asset = (name: string) =>
			webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'ui', name)).toString();
		const relayHost = RELAY_BASE_URL.replace('https://', '');

		return uiTemplate
			.replace(/\{\{CSP_SOURCE\}\}/g, webview.cspSource)
			.replace(/\{\{STYLE_URI\}\}/g, asset('styles.css'))
			.replace(/\{\{APP_URI\}\}/g, asset('app.js'))
			.replace(/\{\{IS_WEB\}\}/g, String(this._isWeb))
			.replace(/\{\{RELAY_BASE\}\}/g, RELAY_BASE_URL)
			.replace(/\{\{RELAY_HOST\}\}/g, relayHost);
	}

	public dispose() {
		MCPInspectorPanel.currentPanel = undefined;
		MCPAppViewPanel.current?.dispose();

		this._panel.dispose();

		while (this._disposables.length) {
			const disposable = this._disposables.pop();
			if (disposable) {
				disposable.dispose();
			}
		}
	}

    /**
     * Keeps the tool schemas for execution and describes their controls to the
     * webview. Field mapping stays on this side so desktop and web share it.
     */
    private rememberTools(tools: Tool[] | undefined): Array<Tool & { fields: ToolField[] }> {
        const list = tools ?? [];
        this._tools = new Map(list.map((tool) => [tool.name, tool]));
        return list.map((tool) => ({
            ...tool,
            fields: buildToolFields(tool.input_schema),
        }));
    }

    private async handleStdioConnection(connectionData: any) {
		try {
			// Create a new MCP client for this session
			MCPAppViewPanel.current?.dispose();
			this._tools.clear();
			this._mcpClient = new MCPClient(this._secrets, undefined, vscodeNotifier, clientInfo());

			const serverScriptPath = connectionData.command;
			const scriptArgs = connectionData.args || '';

			
			// Connect to the server using STDIO
			const result = await this._mcpClient.connectToStdio(serverScriptPath, scriptArgs);

			
			if (result.success) {
				// Send success message back to webview
				this._panel.webview.postMessage({
					command: 'connectionStatus',
					data: {
						success: true,
						tools: this.rememberTools(result.tools),
						skills: result.skills ?? [],
						skillsDirectoryRead: result.skillsDirectoryRead ?? false,
						...(result.skillsError ? { skillsError: result.skillsError } : {})
					}
				});
				this._viewEvents = [];
				this._executions.clear();
				this.postExecutions();
				void this.postProtocol();
				void this.handleAppsCheck();
			} else {
				// Send error message back to webview
				this._panel.webview.postMessage({
					command: 'connectionStatus',
					data: {
						success: false,
						error: result.error,
						details: result.details,
						kind: result.kind
					}
				});
			}
		} catch (error) {
			this._panel.webview.postMessage({
				command: 'connectionStatus',
				data: {
					success: false,
					error: error instanceof Error ? error.message : 'Unknown error occurred',
					kind: 'transport'
				}
			});
		}
	}

	private async handleRemoteConnection(connectionData: any) {
		try {
			const tls = connectionData.tls
				? normalizeTlsConfig(connectionData.tls)
				: readTlsConfig();
			if (connectionData.tls) {
				await saveTlsConfig(tls);
			}
			MCPAppViewPanel.current?.dispose();
			this._tools.clear();
			this._mcpClient = new MCPClient(this._secrets, tls, vscodeNotifier, clientInfo());

			const serverUrl = connectionData.serverUrl;
			const headers: Record<string, string> | undefined =
				connectionData.headers && Object.keys(connectionData.headers).length > 0
					? connectionData.headers
					: undefined;
			const relayBase: string | undefined = connectionData.relayBase;
			const authMode = connectionData.authMode === 'static' ? 'static' : 'oauth';

			const result = await this._mcpClient.connectToRemote(
				serverUrl,
				headers,
				relayBase,
				(phase) => {
					this._panel.webview.postMessage({
						command: 'connectionStatus',
						data: { phase },
					});
				},
				authMode,
			);

			if (result.success) {
				this._panel.webview.postMessage({
					command: 'connectionStatus',
					data: {
						success: true,
						tools: this.rememberTools(result.tools),
						skills: result.skills ?? [],
						skillsDirectoryRead: result.skillsDirectoryRead ?? false,
						...(result.skillsError ? { skillsError: result.skillsError } : {}),
						transport: result.transport
					}
				});
				this._viewEvents = [];
				this._executions.clear();
				this.postExecutions();
				void this.postProtocol();
				void this.handleAppsCheck();
			} else {
				this._panel.webview.postMessage({
					command: 'connectionStatus',
					data: {
						success: false,
						error: result.error,
						details: result.details,
						corsLikely: result.corsLikely,
						kind: result.kind,
						curl: result.curl
					}
				});

				// The panel may be hidden or the user may be in the browser
				// finishing sign-in, so surface the failure as a notification too.
				const notification = result.corsLikely
					? 'Connection failed: the server did not allow this editor\u2019s origin. Use the relay or allow the origin.'
					: result.authRequired
						? `Sign-in failed: ${result.error ?? 'Unknown error'}`
						: (result.error ?? 'Could not connect to the MCP server');
				void vscode.window.showErrorMessage(`MCP Inspector: ${notification}`);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unknown error occurred';
			this._panel.webview.postMessage({
				command: 'connectionStatus',
				data: {
					success: false,
					error: message,
					kind: 'transport'
				}
			});
			void vscode.window.showErrorMessage(`MCP Inspector: ${message}`);
		}
	}

	private async postTlsConfig() {
		if (this._isWeb) {
			return;
		}
		this._panel.webview.postMessage({
			command: 'tlsConfig',
			data: readTlsConfig(),
		});
	}

	private async handlePickTlsFile(field: unknown) {
		if (this._isWeb || (field !== 'ca' && field !== 'cert' && field !== 'key')) {
			return;
		}

		const labels = {
			ca: { open: 'Use CA bundle', title: 'Select the certificate authority bundle' },
			cert: { open: 'Use client certificate', title: 'Select the client certificate' },
			key: { open: 'Use client key', title: 'Select the client private key' },
		} as const;

		const selection = await vscode.window.showOpenDialog({
			canSelectFiles: true,
			canSelectFolders: false,
			canSelectMany: false,
			openLabel: labels[field].open,
			title: labels[field].title,
			filters: {
				'PEM files': ['pem', 'crt', 'cer', 'key'],
				'All files': ['*'],
			},
		});

		const picked = selection?.[0];
		if (picked) {
			this._panel.webview.postMessage({
				command: 'tlsFilePicked',
				data: { field, path: picked.fsPath },
			});
		}
	}

	private async handlePickCommand() {
		const selection = await vscode.window.showOpenDialog({
			canSelectFiles: true,
			canSelectFolders: false,
			canSelectMany: false,
			openLabel: 'Use as command',
			title: 'Select the MCP server script',
			filters: {
				'Server scripts': ['js', 'mjs', 'cjs', 'ts', 'py', 'sh', 'rb', 'exe', 'cmd', 'bat'],
				'All files': ['*'],
			},
		});

		const picked = selection?.[0];
		if (picked) {
			this._panel.webview.postMessage({
				command: 'commandPicked',
				data: { path: picked.fsPath },
			});
		}
	}

    private async handleMCPDisconnect(){
        if (this._mcpClient) {
			await this._mcpClient.disconnect();
			MCPAppViewPanel.current?.dispose();
			this._mcpClient = null;
			this._tools.clear();
			this._viewEvents = [];
			this._executions.clear();
			this.postExecutions();
			void this.postProtocol();
			
			// Send disconnect status to webview
			this._panel.webview.postMessage({
				command: 'connectionStatus',
				data: {
					success: true,
					disconnected: true
				}
			});
			this._panel.webview.postMessage({ command: 'appsFindings', data: null });
			this._panel.webview.postMessage({ command: 'appsRender', data: null });
		}
    }

	private async handleRefresh() {
		if (!this._mcpClient) {
			return;
		}

		this._panel.webview.postMessage({
			command: 'appsStatus',
			data: { phase: 'Refreshing…' },
		});

		try {
			const tools = this.rememberTools(await this._mcpClient.refreshTools());
			this._panel.webview.postMessage({
				command: 'toolsUpdated',
				data: { tools },
			});
			await this.refreshSkillsPanel();
			await this.handleAppsCheck();
		} catch (error) {
			this._panel.webview.postMessage({
				command: 'appsStatus',
				data: {
					phase: `Refresh failed: ${error instanceof Error ? error.message : String(error)}`,
					failed: true,
				},
			});
		}
	}

	private async refreshSkillsPanel(): Promise<void> {
		if (!this._mcpClient) {
			return;
		}
		try {
			const skills = await this._mcpClient.refreshSkills();
			this._panel.webview.postMessage({
				command: 'skillsUpdated',
				data: { skills },
			});
		} catch (error) {
			this._panel.webview.postMessage({
				command: 'skillsUpdated',
				data: {
					skills: [],
					skillsError: error instanceof Error ? error.message : String(error),
				},
			});
		}
	}

	private async handleReadSkill(data: any) {
		const uri = typeof data?.uri === 'string' ? data.uri : '';
		const ref = typeof data?.ref === 'string' && data.ref.length > 0 ? data.ref : undefined;
		if (!this._mcpClient || !uri) {
			this._panel.webview.postMessage({
				command: 'skillFile',
				data: { uri, ref: data?.ref ?? '', success: false, error: 'Not connected to MCP server' },
			});
			return;
		}
		const result = await this._mcpClient.readSkill(uri, ref);
		this._panel.webview.postMessage({
			command: 'skillFile',
			data: { uri, ref: data?.ref ?? '', ...result },
		});
		void this.postProtocol();
	}

	private async handleReadSkillDirectory(data: any) {
		const uri = typeof data?.uri === 'string' ? data.uri : '';
		const directoryUri = typeof data?.directoryUri === 'string' ? data.directoryUri : '';
		if (!this._mcpClient || !uri || !directoryUri) {
			this._panel.webview.postMessage({
				command: 'skillDirectory',
				data: {
					uri,
					directoryUri,
					success: false,
					error: 'Not connected to MCP server',
				},
			});
			return;
		}
		const result = await this._mcpClient.readSkillDirectory(directoryUri);
		this._panel.webview.postMessage({
			command: 'skillDirectory',
			data: { ...result, uri, directoryUri },
		});
		void this.postProtocol();
	}

	private async handleAppsCheck() {
		if (!this._mcpClient) {
			return;
		}

		this._panel.webview.postMessage({
			command: 'appsStatus',
			data: { phase: 'Checking apps…' },
		});

		try {
			const result = await this._mcpClient.checkApps();
			this._panel.webview.postMessage({ command: 'appsFindings', data: result });
			void this.postProtocol();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this._panel.webview.postMessage({
				command: 'appsFindings',
				data: {
					findings: [],
					verdict: { ok: false, summary: `Could not check MCP Apps: ${message}` },
					connectError: message,
				},
			});
			void this.postProtocol();
		}
	}

	private async handleRenderApp(
		uri: string | undefined,
		target: 'inline' | 'beside' = 'inline',
		executionId?: string,
	) {
		if (!this._mcpClient) {
			return;
		}

		if (!uri) {
			this._panel.webview.postMessage({
				command: 'appsStatus',
				data: { phase: 'No App resource was selected.', failed: true },
			});
			return;
		}

		const toolsForUri = [...this._tools.values()].filter(tool => uiUriOf(tool) === uri);
		if (toolsForUri.length === 0) {
			this._panel.webview.postMessage({
				command: 'appsStatus',
				data: { phase: `No tool declares ${uri}.`, failed: true },
			});
			return;
		}

		let execution: ToolExecution | undefined;
		if (executionId) {
			execution = this._executions.get(executionId);
			if (!execution) {
				this._panel.webview.postMessage({
					command: 'appsStatus',
					data: { phase: `Execution ${executionId} was not found.`, failed: true },
				});
				return;
			}

			const executionTool = this._tools.get(execution.toolName);
			if (!executionTool || uiUriOf(executionTool) !== uri) {
				this._panel.webview.postMessage({
					command: 'appsStatus',
					data: {
						phase: `Execution ${execution.id} belongs to ${execution.toolName}, which is not linked to ${uri}.`,
						failed: true,
					},
				});
				return;
			}
		}

		this._panel.webview.postMessage({
			command: 'appsStatus',
			data: {
				phase: execution
					? `Loading ${uri} with execution ${execution.id}…`
					: `Loading ${uri}…`,
			},
		});

		try {
			const resource = await this._mcpClient.readResource(uri);
			const content = resource.contents?.[0] as
				| { text?: string; blob?: string; _meta?: { ui?: { csp?: unknown } } }
				| undefined;

			let html = content?.text;
			if (!html && content?.blob) {
				// atob and TextDecoder are globals in both Node and the web worker.
				const decode = (globalThis as any).atob as (value: string) => string;
				const bytes = Uint8Array.from(decode(content.blob), (char: string) =>
					char.charCodeAt(0),
				);
				const Decoder = (globalThis as any).TextDecoder as new (
					label?: string,
				) => { decode(input: Uint8Array): string };
				html = new Decoder("utf-8").decode(bytes);
			}
			if (!html) {
				throw new Error('The UI resource returned no HTML.');
			}

			const csp =
				content?._meta?.ui?.csp ??
				toolsForUri
					.map(tool => (tool._meta as { ui?: { csp?: unknown } } | undefined)?.ui?.csp)
					.find(Boolean);
			const openBeside = target === 'beside' || hasCspDomains(csp);

			const payload = {
				uri,
				html,
				csp,
				tool: execution?.toolName ?? null,
				execution: execution ?? null,
				executionId: execution?.id,
				args: execution?.arguments,
				result: execution?.result,
				success: execution ? execution.status === 'success' : undefined,
				error: execution?.error,
			};

			if (openBeside) {
				MCPAppViewPanel.show(
					this._extensionUri,
					`MCP App: ${uri}`,
					payload,
					csp,
					(webview, data) => this.handleViewRequest(webview, data),
					event => this.recordViewEvent(event),
				);
				this._panel.webview.postMessage({
					command: 'appsStatus',
					data: {
						phase:
							target === 'beside'
								? `Opened ${uri} beside.`
								: `Opened ${uri} beside because it declares external resources.`,
					},
				});
			} else {
				this._panel.webview.postMessage({ command: 'appsRender', data: payload });
			}

			void this.postProtocol();
		} catch (error) {
			this._panel.webview.postMessage({
				command: 'appsStatus',
				data: {
					phase: `Render failed: ${error instanceof Error ? error.message : String(error)}`,
					failed: true,
				},
			});
		}
	}

	private recordExecution(
		toolName: string,
		args: Record<string, unknown>,
		call: ToolResult,
		source: ExecutionSource,
		startedAt: number,
	): ToolExecution {
		const result = call.result as ToolExecution['result'];
		const isError = Boolean((result as { isError?: boolean } | undefined)?.isError);
		const execution = this._executions.add({
			toolName,
			arguments: args,
			result,
			status: call.success && !isError ? 'success' : 'error',
			duration: Date.now() - startedAt,
			error: call.error,
			source,
		});

		this.postExecutions();
		void this.postProtocol();
		return execution;
	}

	private postExecutions(): void {
		this._panel.webview.postMessage({
			command: 'executions',
			data: { executions: this._executions.list() },
		});
	}

	private async postProtocol(): Promise<void> {
		const events: TimelineEvent[] = [];
		const recording = this._mcpClient?.getRecording();
		if (recording) {
			for (const event of recording.events) {
				events.push({ ...event, t: recording.startedAt + event.t });
			}
		}

		events.push(...this._viewEvents);
		events.sort((left, right) => left.t - right.t);

		this._panel.webview.postMessage({
			command: 'protocolEvents',
			data: { events: events.slice(-2000) },
		});
	}

	private recordViewEvent(event: TimelineEvent): void {
		if (!event || event.channel !== 'view' || !event.msg) {
			return;
		}

		this._viewEvents.push(event);
		if (this._viewEvents.length > 1000) {
			this._viewEvents.shift();
		}
		void this.postProtocol();
	}

	private async handleViewRequest(
		webview: vscode.Webview,
		data: { id?: number; method?: string; params?: any },
	) {
		const id = data?.id;
		if (id === undefined || !this._mcpClient) {
			return;
		}

		try {
			if (data.method === 'tools/call') {
				const name = data.params?.name;
				const tool = this._tools.get(name);
				const meta = tool?._meta as { ui?: { visibility?: unknown } } | undefined;
				const visibility = Array.isArray(meta?.ui?.visibility)
					? meta.ui.visibility
					: ['model', 'app'];
				if (!tool || !visibility.includes('app')) {
					await webview.postMessage({
						command: 'viewResponse',
						data: {
							id,
							error: {
								code: -32603,
								message: `${name ?? 'tool'} is not visible to apps`,
							},
						},
					});
					return;
				}

				const startedAt = Date.now();
				const call = await this._mcpClient.executeTool(
					name,
					data.params?.arguments ?? {},
				);
				this.recordExecution(
					name,
					data.params?.arguments ?? {},
					call,
					'view',
					startedAt,
				);
				const result = call.success
					? call.result
					: { content: [{ type: 'text', text: call.error ?? 'Tool failed' }], isError: true };
				await webview.postMessage({
					command: 'viewResponse',
					data: { id, result },
				});
				return;
			}

			if (data.method === 'resources/read') {
				const result = await this._mcpClient.readResource(data.params?.uri);
				await webview.postMessage({
					command: 'viewResponse',
					data: { id, result },
				});
				void this.postProtocol();
				return;
			}

			if (data.method === 'ping') {
				await webview.postMessage({
					command: 'viewResponse',
					data: { id, result: {} },
				});
				return;
			}

			await webview.postMessage({
				command: 'viewResponse',
				data: { id, error: { code: -32601, message: `Unsupported host call: ${data.method}` } },
			});
		} catch (error) {
			await webview.postMessage({
				command: 'viewResponse',
				data: {
					id,
					error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
				},
			});
		}
	}

	private async handleOpenSettings(kind?: string) {
		const query = kind === 'tls'
			? 'mcp--inspector.tls'
			: '@ext:DhananjaySenday.mcp--inspector';
		await vscode.commands.executeCommand('workbench.action.openSettings', query);
	}

	private async handleToolExecution(payload: any) {
		const toolName = typeof payload?.toolName === 'string' ? payload.toolName : '';
		try {
			if (!this._mcpClient) {
				throw new Error('Not connected to MCP server');
			}

			const tool = this._tools.get(toolName);
			if (!tool) {
				throw new Error(`Unknown tool: ${toolName || '(missing name)'}`);
			}

			const built = payload?.mode === 'raw'
				? parseRawArguments(
					typeof payload?.text === 'string' ? payload.text : '',
					tool.input_schema,
				)
				: buildToolArguments(
					tool.input_schema,
					payload && typeof payload.values === 'object' && payload.values
						? payload.values
						: {},
				);

			if (built.errors.length > 0) {
				this._panel.webview.postMessage({
					command: 'toolValidationErrors',
					data: { errors: built.errors }
				});
				return;
			}

			const startedAt = Date.now();
			const result = await this._mcpClient.executeTool(toolName, built.arguments);
			const execution = this.recordExecution(
				toolName,
				built.arguments,
				result,
				payload?.render ? 'run-and-render' : 'manual',
				startedAt,
			);

			this._panel.webview.postMessage({
				command: 'toolExecutionResponse',
				data: { ...result, executionId: execution.id, execution },
			});

			if (payload?.render) {
				const uri = uiUriOf(tool);
				if (uri) {
					await this.handleRenderApp(
						uri,
						payload?.target === 'beside' ? 'beside' : 'inline',
						execution.id,
					);
				} else {
					this._panel.webview.postMessage({
						command: 'appsStatus',
						data: { phase: `${tool.name} has no App to render.`, failed: true },
					});
				}
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unknown error occurred';
			this._panel.webview.postMessage({
				command: 'toolExecutionResponse',
				data: {
					success: false,
					error: message,
					kind: message === 'Not connected to MCP server' ? 'transport' : 'tool'
				}
			});
		}
	}
}