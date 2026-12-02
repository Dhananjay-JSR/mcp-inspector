import { getState, onAny, platform, send, setState } from "./bridge.js";
import { disposeView, mountView } from "./view-host.js";

const isWeb = platform.isWeb;
const relayBase = platform.relayBase;
let isConnected = false;
let relayAttempted = false;
let executeStartedAt = 0;
let lastError = null;
let lastToolPayload = null;
let _initialized = false;

function setStatus(kind, text, details) {
	const panel = document.getElementById('statusPanel');
	const indicator = document.getElementById('statusIndicator');
	const detailsBox = document.getElementById('statusDetails');
	const detailsText = document.getElementById('statusDetailsText');

	panel.className = kind ? 'status ' + kind : 'status';
	indicator.className = 'status-indicator status-' + (kind || 'disconnected');
	document.getElementById('status').textContent = text;

	if (details) {
		detailsText.textContent = details;
		detailsBox.hidden = false;
	} else {
		detailsText.textContent = '';
		detailsBox.hidden = true;
	}
}

function setBusy(busy) {
	const button = document.getElementById('connectButton');
	button.disabled = busy;
	document.getElementById('connectButtonText').textContent = busy
		? 'Connecting…'
		: (isConnected ? 'Disconnect' : 'Connect');
}

function handleTransportChange() {
	const transportType = document.getElementById('transportType').value;
	document.getElementById('stdioSection').classList.toggle('active', transportType === 'stdio');
	document.getElementById('remoteSection').classList.toggle('active', transportType === 'remote');
	saveState();
}

function handleAuthModeChange() {
	const mode = document.getElementById('authMode').value;
	document.getElementById('authHint').textContent = mode === 'static'
		? 'Send an Authorization header with every request. The inspector will not start an OAuth flow.'
		: 'OAuth 2.0 authorization code flow with PKCE (RFC 6749). The inspector opens a browser only when the server advertises OAuth metadata; a plain 401 shows an authentication error instead.';
	saveState();
}

function saveState() {
	if (!_initialized) {
		return;
	}
	setState({
		transportType: document.getElementById('transportType').value,
		command: document.getElementById('command').value,
		scriptArgs: document.getElementById('scriptArgs').value,
		serverUrl: document.getElementById('serverUrl').value,
		authMode: document.getElementById('authMode').value,
		tlsCaFile: tlsValue('tlsCaFile'),
		tlsClientCertFile: tlsValue('tlsClientCertFile'),
		tlsClientKeyFile: tlsValue('tlsClientKeyFile')
	});
}

function restoreState() {
	const state = getState();
	if (!state) {
		return;
	}

	// Older versions stored "sse" or "streamable-http" as the transport.
	let transportType = state.transportType;
	if (transportType === 'sse' || transportType === 'streamable-http') {
		transportType = 'remote';
	}
	if (transportType && !(isWeb && transportType === 'stdio')) {
		document.getElementById('transportType').value = transportType;
		document.getElementById('stdioSection').classList.toggle('active', transportType === 'stdio');
		document.getElementById('remoteSection').classList.toggle('active', transportType === 'remote');
	}
	if (state.command) {
		document.getElementById('command').value = state.command;
	}
	if (state.scriptArgs) {
		document.getElementById('scriptArgs').value = state.scriptArgs;
	}
	const savedUrl = state.serverUrl || state.streamableHttpUrl;
	if (savedUrl) {
		document.getElementById('serverUrl').value = savedUrl;
	}
	if (state.authMode) {
		document.getElementById('authMode').value = state.authMode;
	}
	['tlsCaFile', 'tlsClientCertFile', 'tlsClientKeyFile'].forEach(id => {
		const input = document.getElementById(id);
		if (input && state[id]) {
			input.value = state[id];
		}
	});
	handleAuthModeChange();
}

function pickCommand() {
	send('pickCommand');
}

function openRelayRepo() {
	send('openRelayRepo');
}

function addHeader(key = '', value = '') {
	const list = document.getElementById('headersList');
	const row = document.createElement('div');
	row.className = 'header-row';

	const keyInput = document.createElement('input');
	keyInput.type = 'text';
	keyInput.placeholder = 'Header name';
	keyInput.value = key;

	const valueInput = document.createElement('input');
	valueInput.type = 'text';
	valueInput.placeholder = 'Header value';
	valueInput.value = value;

	const removeButton = document.createElement('button');
	removeButton.type = 'button';
	removeButton.className = 'remove-btn';
	removeButton.title = 'Remove header';
	removeButton.textContent = '✕';
	removeButton.addEventListener('click', () => row.remove());

	row.append(keyInput, valueInput, removeButton);
	list.appendChild(row);
}

function getHeaders() {
	const rows = document.getElementById('headersList').querySelectorAll('.header-row');
	const headers = {};
	rows.forEach(row => {
		const inputs = row.querySelectorAll('input');
		const key = inputs[0].value.trim();
		if (key) {
			headers[key] = inputs[1].value;
		}
	});
	return headers;
}

function tlsValue(id) {
	const field = document.getElementById(id);
	return field ? field.value.trim() : '';
}

function getTlsConfig() {
	return {
		caPath: tlsValue('tlsCaFile') || undefined,
		certPath: tlsValue('tlsClientCertFile') || undefined,
		keyPath: tlsValue('tlsClientKeyFile') || undefined
	};
}

function pickTlsFile(field) {
	send('pickTlsFile', { field });
}

function clearTlsFile(field) {
	const ids = { ca: 'tlsCaFile', cert: 'tlsClientCertFile', key: 'tlsClientKeyFile' };
	const input = document.getElementById(ids[field]);
	if (input) {
		input.value = '';
		tlsChanged();
	}
}

function tlsChanged() {
	saveState();
	send('saveTlsConfig', getTlsConfig());
}

function errorTitle(kind) {
	return {
		config: 'Configuration',
		dns: 'Host not found',
		tls: 'TLS certificate',
		cors: 'Blocked by the browser',
		auth: 'Authentication',
		transport: 'Network',
		protocol: 'Protocol',
		tool: 'Tool call'
	}[kind] || 'Connection failed';
}

function hideErrorCard() {
	const card = document.getElementById('errorCard');
	if (card) {
		card.hidden = true;
	}
	lastError = null;
}

function showErrorCard(data, offerRelay) {
	const card = document.getElementById('errorCard');
	const message = data.error || 'Unknown error';
	const details = data.details || message;
	const kind = data.kind || (data.authRequired ? 'auth' : 'transport');
	lastError = {
		kind: kind,
		curl: data.curl || ''
	};

	document.getElementById('errorCardTitle').textContent = errorTitle(kind);
	document.getElementById('errorCardMessage').textContent = message;
	document.getElementById('errorCardDetails').textContent = details;
	document.getElementById('settingsErrorButton').hidden = isWeb || kind !== 'tls';
	document.getElementById('curlErrorButton').hidden = !data.curl;
	document.getElementById('relayErrorButton').hidden = !offerRelay;
	document.getElementById('relayNote').hidden = !offerRelay;
	card.hidden = false;
	card.scrollIntoView({ block: 'nearest' });
}

function retryConnection() {
	hideErrorCard();
	connect();
}

function openErrorSettings() {
	if (!lastError) {
		return;
	}
	send('openSettings', { kind: lastError.kind });
}

function copyErrorCurl() {
	if (!lastError || !lastError.curl) {
		return;
	}
	send('copyToClipboard', { text: lastError.curl });
	const button = document.getElementById('curlErrorButton');
	const label = button.textContent;
	button.textContent = 'Copied';
	setTimeout(() => {
		button.textContent = label;
	}, 1200);
}

function getServerUrl() {
	return document.getElementById('serverUrl').value.trim();
}

function connectViaRelay() {
	const upstream = getServerUrl();
	if (!upstream) {
		return;
	}
	relayAttempted = true;
	hideErrorCard();
	setBusy(true);
	setStatus('', 'Connecting through the relay…');
	send('connect', {
			transport: 'remote',
			serverUrl: upstream,
			authMode: document.getElementById('authMode').value,
			headers: getHeaders(),
			tls: isWeb ? undefined : getTlsConfig(),
			relayBase
		});
}

function connect() {
	if (isConnected) {
		disconnect();
		return;
	}

	const transportType = document.getElementById('transportType').value;
	let connectionData = {};

	relayAttempted = false;
	hideErrorCard();

	if (isWeb && transportType === 'stdio') {
		setStatus('error', 'STDIO is not available in VS Code for the Web.');
		return;
	}

	if (transportType === 'stdio') {
		const command = document.getElementById('command').value.trim();
		const args = document.getElementById('scriptArgs').value;
		if (!command) {
			setStatus('error', 'Enter the command that starts the server.');
			return;
		}
		connectionData = {
			transport: 'stdio',
			command: command,
			args: args
		};
	} else {
		const serverUrl = getServerUrl();
		if (!serverUrl) {
			setStatus('error', 'Enter the server URL.');
			return;
		}

		let parsedUrl = null;
		try {
			parsedUrl = new URL(serverUrl);
		} catch {
			parsedUrl = null;
		}
		if (!parsedUrl || (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:')) {
			setStatus('error', 'Enter a valid http(s) server URL.');
			return;
		}

		connectionData = {
			transport: 'remote',
			serverUrl,
			authMode: document.getElementById('authMode').value,
			headers: getHeaders(),
			tls: isWeb ? undefined : getTlsConfig()
		};
	}

	setBusy(true);
	setStatus('', 'Connecting…');

	// Send connection data to extension
	send('connect', connectionData);
}

function disconnect() {
	setBusy(true);
	send('disconnect');
}

function updateConnectionUI(connected, transportName, toolCount) {
	const toolsContainer = document.getElementById('toolsContainer');

	isConnected = connected;
	document.getElementById('connectButtonText').textContent = connected ? 'Disconnect' : 'Connect';
	document.getElementById('connectButton').classList.toggle('secondary', connected);
	document.getElementById('connectButton').disabled = false;

	if (connected) {
		const parts = ['Connected'];
		if (transportName) {
			parts.push(transportName);
		}
		if (toolCount !== undefined) {
			parts.push(toolCount + (toolCount === 1 ? ' tool' : ' tools'));
		}
		setStatus('success', parts.join(' · '));
		toolsContainer.classList.add('visible');
	} else {
		setStatus('', 'Not connected');
		toolsContainer.classList.remove('visible');
	}
}

function transportName(transport) {
	return transport === 'sse' ? 'SSE' : 'Streamable HTTP';
}

let connectedTools = [];
let connectedTransport = '';
let lastAppsResult = null;

function toolUi(tool) {
	const meta = tool && tool._meta;
	const ui = (meta && meta.ui) || {};
	const uri = ui.resourceUri || (meta && meta['ui/resourceUri']);
	const explicitVisibility = Array.isArray(ui.visibility) && ui.visibility.length > 0;
	return {
		uri,
		explicitVisibility,
		visibility: explicitVisibility ? ui.visibility : ['model', 'app'],
		csp: ui.csp,
	};
}

function appGroups(tools) {
	const groups = new Map();
	for (const tool of tools) {
		const ui = toolUi(tool);
		if (!ui.uri) {
			continue;
		}
		if (!groups.has(ui.uri)) {
			groups.set(ui.uri, { uri: ui.uri, title: tool.name, tools: [] });
		}
		groups.get(ui.uri).tools.push({ tool, ui });
	}
	return Array.from(groups.values());
}

function visibilityChips(ui) {
	const wrap = document.createElement('span');
	wrap.className = 'vis-chips';
	if (!ui.explicitVisibility) {
		wrap.title = 'Default visibility: model + app';
	}
	for (const value of ui.visibility) {
		const chip = document.createElement('span');
		const valid = value === 'model' || value === 'app';
		chip.className = 'vis-chip ' + (valid ? 'vis-' + value : 'vis-invalid');
		chip.textContent = value;
		chip.title = valid
			? value === 'model'
				? 'Visible to the model (agent) and callable by it.'
				: 'Callable by this MCP App via tools/call.'
			: `Invalid visibility value "${value}"; expected model or app.`;
		chip.setAttribute('aria-label', chip.title);
		wrap.append(chip);
	}
	return wrap;
}

function setAppsSummary(text, kind) {
	const summary = document.getElementById('appsSummary');
	summary.textContent = text || '';
	summary.className = 'apps-summary' + (kind ? ' ' + kind : '');
}

function findingCard(finding) {
	const card = document.createElement('div');
	card.className = 'finding finding-' + (finding.severity || 'info');
	const header = document.createElement('div');
	header.className = 'finding-header';
	const id = document.createElement('span');
	id.className = 'finding-id';
	id.textContent = finding.id;
	const title = document.createElement('span');
	title.className = 'finding-title';
	title.textContent = finding.title;
	header.append(id, title);

	const detail = document.createElement('p');
	detail.className = 'finding-detail';
	detail.textContent = finding.detail;

	const fix = document.createElement('p');
	fix.className = 'finding-fix';
	fix.textContent = 'Fix: ' + finding.fix;

	card.append(header, detail, fix);

	if (finding.tool || finding.resourceUri) {
		const meta = document.createElement('p');
		meta.className = 'finding-meta';
		meta.textContent = [
			finding.tool ? 'tool: ' + finding.tool : '',
			finding.resourceUri ? 'resource: ' + finding.resourceUri : '',
		].filter(Boolean).join('  ·  ');
		card.append(meta);
	}

	return card;
}

function appForFinding(finding, groups) {
	if (finding.resourceUri) {
		return groups.find(group => group.uri === finding.resourceUri) || null;
	}
	if (finding.tool) {
		return groups.find(group =>
			group.tools.some(entry => entry.tool.name === finding.tool)
		) || null;
	}
	return null;
}

function scrollToApp(uri) {
	const card = Array.from(document.querySelectorAll('.app-card'))
		.find(element => element.dataset.appUri === uri);
	if (card) {
		card.scrollIntoView({ block: 'nearest' });
	}
}

function renderAppsPanel() {
	const panel = document.getElementById('appsPanel');
	if (connectedTools.length === 0) {
		panel.hidden = true;
		return;
	}

	panel.hidden = false;

	const groups = appGroups(connectedTools);
	const count = document.getElementById('appsCount');
	count.textContent = groups.length + (groups.length === 1 ? ' app' : ' apps');

	if (!lastAppsResult) {
		setAppsSummary('Checking MCP Apps…');
	} else if (lastAppsResult.connectError) {
		setAppsSummary(
			(lastAppsResult.verdict && lastAppsResult.verdict.summary) || 'Could not check MCP Apps.',
			'fail'
		);
	} else {
		setAppsSummary(
			(lastAppsResult.verdict && lastAppsResult.verdict.summary) || '',
			lastAppsResult.verdict && lastAppsResult.verdict.ok ? 'ok' : 'fail'
		);
	}

	const list = document.getElementById('appsList');
	const section = document.getElementById('appsSectionFindings');
	list.replaceChildren();
	section.replaceChildren();

	if (groups.length === 0) {
		const empty = document.createElement('p');
		empty.className = 'apps-empty';
		empty.textContent = 'No tool declares a UI resource.';
		list.append(empty);
	}

	const findings = (lastAppsResult && lastAppsResult.findings) || [];
	const grouped = new Map(groups.map(group => [group.uri, []]));
	const sectionFindings = [];

	for (const finding of findings) {
		const app = appForFinding(finding, groups);
		if (app) {
			grouped.get(app.uri).push(finding);
		} else {
			sectionFindings.push(finding);
		}
	}

	for (const group of groups) {
		const appFindings = grouped.get(group.uri) || [];
		const errors = appFindings.filter(finding => finding.severity === 'error').length;
		const warnings = appFindings.filter(finding => finding.severity === 'warning').length;
		const notCallable = group.tools.filter(entry => !entry.ui.visibility.includes('app'));

		const card = document.createElement('div');
		card.className = 'app-card';
		card.dataset.appUri = group.uri;

		const header = document.createElement('div');
		header.className = 'app-card-header';

		const titleWrap = document.createElement('div');
		titleWrap.className = 'app-card-title-wrap';
		const title = document.createElement('strong');
		title.className = 'app-card-title';
		title.textContent = group.title;
		const badge = document.createElement('span');
		badge.className = 'apps-badge';
		badge.textContent = 'MCP App';
		const uri = document.createElement('div');
		uri.className = 'app-card-uri';
		uri.textContent = group.uri;
		titleWrap.append(title, badge, uri);

		const actions = document.createElement('div');
		actions.className = 'app-card-actions';
		const status = document.createElement('span');
		status.className = 'app-status ' + (errors ? 'fail' : warnings || notCallable.length ? 'warn' : 'ok');
		status.textContent = !lastAppsResult
			? 'checking…'
			: errors
				? errors + (errors === 1 ? ' error' : ' errors')
				: warnings
					? warnings + (warnings === 1 ? ' warning' : ' warnings')
					: notCallable.length
						? notCallable.length + ' not app-callable'
						: 'OK';
		const openBeside = document.createElement('button');
		openBeside.type = 'button';
		openBeside.className = 'app-open-beside';
		openBeside.textContent = 'Open beside';
		openBeside.addEventListener('click', () => openAppBeside(group.tools[0].tool.name));
		const render = document.createElement('button');
		render.type = 'button';
		render.className = 'secondary';
		render.textContent = 'Render here';
		render.addEventListener('click', () => renderApps(group.tools[0].tool.name, group.uri));
		actions.append(status, openBeside, render);
		header.append(titleWrap, actions);

		const toolsLine = document.createElement('div');
		toolsLine.className = 'app-card-tools';
		const toolsLabel = document.createElement('span');
		toolsLabel.className = 'app-card-tools-label';
		toolsLabel.textContent = 'Tools';
		toolsLine.append(toolsLabel);
		for (const entry of group.tools) {
			const name = document.createElement('code');
			name.textContent = entry.tool.name;
			toolsLine.append(name, visibilityChips(entry.ui));
			if (!entry.ui.visibility.includes('app')) {
				const note = document.createElement('span');
				note.className = 'not-callable';
				note.textContent = 'not callable by app';
				note.title = 'The View cannot call this tool; visibility must include "app".';
				toolsLine.append(note);
			}
		}

		const access = document.createElement('div');
		access.className = 'app-card-access' + (notCallable.length ? ' warn' : '');
		const callable = group.tools.filter(entry => entry.ui.visibility.includes('app'));
		access.textContent = notCallable.length === 0
			? 'App can call: ' + group.tools.map(entry => entry.tool.name).join(', ')
			: 'App can call: ' +
				(callable.map(entry => entry.tool.name).join(', ') || 'none') +
				' · not callable: ' +
				notCallable.map(entry => entry.tool.name).join(', ');

		const view = document.createElement('div');
		view.className = 'app-view';
		view.hidden = true;

		card.append(header, toolsLine, access);
		for (const finding of appFindings) {
			card.append(findingCard(finding));
		}
		card.append(view);
		list.append(card);
	}

	if (sectionFindings.length > 0) {
		const heading = document.createElement('h3');
		heading.className = 'apps-section-heading';
		heading.textContent = 'Other findings';
		section.append(heading);
		for (const finding of sectionFindings) {
			section.append(findingCard(finding));
		}
	}
}

function renderAppsFindings(result) {
	lastAppsResult = result;

	if (!result) {
		lastAppsResult = null;
		document.getElementById('appsPanel').hidden = true;
		document.getElementById('appsList').replaceChildren();
		document.getElementById('appsSectionFindings').replaceChildren();
		document.getElementById('appView').hidden = true;
		setAppsSummary('');
		disposeView();
		return;
	}

	renderAppsPanel();
}

function refreshAll() {
	if (!isConnected) {
		return;
	}
	setAppsSummary('Refreshing tools and MCP Apps…');
	send('refresh');
}

function openAppBeside(tool) {
	if (!tool) {
		return;
	}
	setAppsSummary('Opening ' + tool + ' beside…');
	send('renderApps', { tool: targetTool(tool), target: 'beside' });
}

function targetTool(tool) {
	const group = appGroups(connectedTools).find(candidate =>
		candidate.tools.some(entry => entry.tool.name === tool)
	);
	return group ? group.tools[0].tool.name : tool;
}

function renderApps(tool, uri) {
	const groups = appGroups(connectedTools);
	const group = (uri && groups.find(candidate => candidate.uri === uri)) ||
		(tool && groups.find(candidate => candidate.tools.some(entry => entry.tool.name === tool)));
	const target = group ? group.tools[0].tool.name : tool;
	if (!target) {
		setAppsSummary('No tool declares a UI resource.', 'fail');
		return;
	}
	setAppsSummary('Rendering ' + target + '…');
	send('renderApps', { tool: target });
}

function displayTools(tools) {
	const toolsList = document.getElementById('toolsList');
	toolsList.replaceChildren();
	document.getElementById('toolCount').textContent = tools.length + (tools.length === 1 ? ' tool' : ' tools');

	tools.forEach(tool => {
		const fields = Array.isArray(tool.fields) ? tool.fields : [];

		const row = document.createElement('div');
		row.className = 'tool-container';

		const item = document.createElement('div');
		item.className = 'tool-item';
		const name = document.createElement('strong');
		name.textContent = tool.name;
		const description = document.createElement('p');
		description.textContent = tool.description || '';
		item.append(name);

		const info = toolUi(tool);
		if (info.uri) {
			const badge = document.createElement('span');
			badge.className = 'apps-badge';
			badge.textContent = 'MCP App';
			name.append(badge);
		}

		item.append(visibilityChips(info));

		if (!info.visibility.includes('model')) {
			const note = document.createElement('span');
			note.className = 'tool-note';
			note.textContent = 'hidden from model';
			note.title = 'Only the View can call this tool.';
			item.append(note);
		}

		if (info.uri) {
			const link = document.createElement('button');
			link.type = 'button';
			link.className = 'app-link';
			link.textContent = 'Linked app';
			link.addEventListener('click', () => scrollToApp(info.uri));
			item.append(link);
		}

		item.append(description);

		const run = document.createElement('button');
		run.className = 'tool-button';
		run.textContent = 'Run';
		run.addEventListener('click', () => showToolModal(tool.name, fields));

		row.append(item, run);
		toolsList.appendChild(row);
	});
}

// Handle messages from the extension
onAny(message => {
	switch (message.command) {
		case 'connectionStatus':
			if (message.data.phase) {
				setStatus('connecting', message.data.phase);
				break;
			}
			if (message.data.disconnected) {
				updateConnectionUI(false);
				hideErrorCard();
				connectedTools = [];
				connectedTransport = '';
				renderAppsFindings(null);
				disposeView();
			} else if (message.data.success) {
				const tools = message.data.tools || [];
				connectedTools = tools;
				connectedTransport = message.data.transport ? transportName(message.data.transport) : '';
				lastAppsResult = null;
				document.getElementById('appsPanel').hidden = false;
				updateConnectionUI(
					true,
					message.data.transport ? transportName(message.data.transport) : '',
					tools.length
				);
				hideErrorCard();
				displayTools(tools);
				renderAppsPanel();
			} else {
				updateConnectionUI(false);
				const error = message.data.error || 'Unknown error';
				const serverUrl = getServerUrl();
				const alreadyRelay = serverUrl.startsWith(relayBase);
				const kind = message.data.authRequired
					? 'auth'
					: (message.data.kind || 'transport');
				const offerRelay = isWeb
					&& (message.data.corsLikely || message.data.kind === 'cors')
					&& !message.data.authRequired
					&& !relayAttempted
					&& !alreadyRelay;
				const authMessage = message.data.authRequired
					? (document.getElementById('authMode').value === 'static'
						? 'This server requires authentication. Add an Authorization header, or switch Authentication to Automatic.'
						: 'Sign-in did not complete. Try connecting again, or check that the server allows this browser origin for its OAuth endpoints.')
					: null;

				setStatus('error', 'Connection failed.');
				showErrorCard({
					error: authMessage || error,
					details: message.data.details || error,
					kind: kind,
					curl: message.data.curl
				}, offerRelay);
			}
			break;
		case 'appsStatus':
			setAppsSummary(message.data && message.data.phase ? message.data.phase : '', message.data && message.data.failed ? 'fail' : '');
			break;
		case 'appsFindings':
			renderAppsFindings(message.data);
			break;
		case 'toolsUpdated': {
			const tools = (message.data && message.data.tools) || [];
			connectedTools = tools;
			lastAppsResult = null;
			updateConnectionUI(true, connectedTransport, tools.length);
			document.getElementById('appsPanel').hidden = false;
			displayTools(tools);
			renderAppsPanel();
			break;
		}
		case 'appsRender': {
			if (!message.data) {
				document.querySelectorAll('.app-view').forEach(element => {
					element.hidden = true;
				});
				document.getElementById('appView').hidden = true;
				disposeView();
				break;
			}

			const data = message.data;
			const group = appGroups(connectedTools).find(candidate => candidate.uri === data.uri);
			const card = group
				? Array.from(document.querySelectorAll('.app-card'))
					.find(element => element.dataset.appUri === group.uri)
				: null;
			const container = (card && card.querySelector('.app-view')) || document.getElementById('appView');
			if (!container) {
				break;
			}

			container.hidden = false;
			setAppsSummary(`Rendered ${data.tool}`, 'ok');
			mountView(container, {
				html: data.html,
				csp: data.csp,
				args: data.args,
				result: data.result,
				onIssue: (kind, issue) => {
					if (kind === 'error') {
						setAppsSummary(`View error: ${(issue && issue.message) || 'unknown'}`, 'fail');
					} else if (kind === 'csp') {
						setAppsSummary(`View CSP violation: ${(issue && issue.violatedDirective) || 'blocked resource'}`, 'fail');
					} else if (kind === 'tool') {
						setAppsSummary(`Tool call rejected: ${(issue && issue.message) || 'unknown'}`, 'fail');
					}
				},
			});
			break;
		}
		case 'commandPicked': {
			const commandInput = document.getElementById('command');
			commandInput.value = message.data.path;
			commandInput.dispatchEvent(new Event('input'));
			break;
		}
		case 'tlsFilePicked': {
			const ids = { ca: 'tlsCaFile', cert: 'tlsClientCertFile', key: 'tlsClientKeyFile' };
			const input = document.getElementById(ids[message.data.field]);
			if (input) {
				input.value = message.data.path;
				tlsChanged();
			}
			break;
		}
		case 'tlsConfig': {
			const ids = {
				caPath: 'tlsCaFile',
				certPath: 'tlsClientCertFile',
				keyPath: 'tlsClientKeyFile'
			};
			Object.entries(ids).forEach(([key, id]) => {
				const input = document.getElementById(id);
				if (input) {
					input.value = message.data[key] || '';
				}
			});
			saveState();
			break;
		}
	}
});

function buildFieldInput(field) {
	if (field.control === 'boolean') {
		const input = document.createElement('input');
		input.type = 'checkbox';
		if (field.defaultValue === true) {
			input.checked = true;
		}
		return input;
	}

	if (field.control === 'enum') {
		const select = document.createElement('select');
		const placeholder = document.createElement('option');
		placeholder.value = '';
		placeholder.textContent = 'Select…';
		select.appendChild(placeholder);
		(field.enumValues || []).forEach(value => {
			const option = document.createElement('option');
			option.value = String(value);
			option.textContent = String(value);
			select.appendChild(option);
		});
		if (field.defaultValue !== undefined && field.defaultValue !== null) {
			select.value = String(field.defaultValue);
		}
		return select;
	}

	if (field.control === 'json') {
		const textarea = document.createElement('textarea');
		textarea.className = 'json-field';
		textarea.rows = 4;
		textarea.spellcheck = false;
		textarea.placeholder = field.container === 'array' ? '[]' : '{}';
		if (field.defaultValue !== undefined && field.defaultValue !== null) {
			textarea.value = JSON.stringify(field.defaultValue, null, 2);
		}
		return textarea;
	}

	const input = document.createElement('input');
	if (field.control === 'number' || field.control === 'integer') {
		input.type = 'number';
		input.step = field.control === 'integer' ? '1' : 'any';
	} else {
		input.type = 'text';
	}
	if (field.defaultValue !== undefined && field.defaultValue !== null) {
		input.value = String(field.defaultValue);
	}
	return input;
}

function createToolField(field) {
	const container = document.createElement('div');
	container.className = 'form-group';

	const label = document.createElement('label');
	label.htmlFor = 'field-' + field.name;
	label.textContent = field.name;
	if (field.required) {
		const marker = document.createElement('span');
		marker.className = 'required-field';
		marker.textContent = '*';
		label.append(' ', marker);
	}
	container.appendChild(label);

	const input = buildFieldInput(field);
	input.id = 'field-' + field.name;
	input.name = field.name;
	if (field.control === 'boolean') {
		const row = document.createElement('div');
		row.className = 'boolean-field';
		row.appendChild(input);
		container.appendChild(row);
	} else {
		container.appendChild(input);
	}

	const hints = [];
	if (field.description) {
		hints.push(field.description);
	}
	if (field.control === 'json') {
		hints.push('JSON ' + (field.container === 'array' ? 'array' : 'object') + '.');
	}
	if (hints.length) {
		const hint = document.createElement('span');
		hint.className = 'field-hint';
		hint.textContent = hints.join(' ');
		container.appendChild(hint);
	}

	return container;
}

function clearToolErrors() {
	const box = document.getElementById('toolErrors');
	box.replaceChildren();
	box.hidden = true;
	document.querySelectorAll('[aria-invalid="true"]').forEach(element => {
		element.removeAttribute('aria-invalid');
	});
}

function showToolErrors(errors) {
	const box = document.getElementById('toolErrors');
	box.replaceChildren();
	const heading = document.createElement('strong');
	heading.textContent = 'Fix these before running';
	box.appendChild(heading);
	const list = document.createElement('ul');
	errors.forEach(error => {
		const item = document.createElement('li');
		item.textContent = error.name
			? error.name + ' ' + error.message
			: error.message;
		list.appendChild(item);
		if (error.name) {
			const input = document.getElementById('field-' + error.name);
			if (input) {
				input.setAttribute('aria-invalid', 'true');
			}
		}
	});
	box.appendChild(list);
	box.hidden = false;
	box.scrollIntoView({ block: 'nearest' });
}

function toggleRawMode() {
	const raw = document.getElementById('rawMode').checked;
	document.getElementById('toolFields').hidden = raw;
	document.getElementById('rawArgsGroup').hidden = !raw;
	clearToolErrors();
}

function hideToolError() {
	const card = document.getElementById('toolErrorCard');
	if (card) {
		card.hidden = true;
	}
}

function showToolError(data) {
	const card = document.getElementById('toolErrorCard');
	const message = data.error || 'The tool call failed.';
	const kind = data.kind || 'tool';
	document.getElementById('toolErrorTitle').textContent = errorTitle(kind);
	document.getElementById('toolErrorMessage').textContent = message;
	document.getElementById('toolErrorDetails').textContent = data.details || message;
	document.getElementById('retryToolButton').hidden = !lastToolPayload;
	card.hidden = false;
	card.scrollIntoView({ block: 'nearest' });
}

function submitToolPayload(data) {
	lastToolPayload = data;
	hideToolError();
	executeStartedAt = performance.now();
	const executeButton = document.getElementById('executeButton');
	const responseViewer = document.getElementById('responseViewer');
	const responseHeader = document.getElementById('responseHeader');
	const responseContent = document.getElementById('responseContent');
	executeButton.disabled = true;
	executeButton.textContent = 'Executing…';
	executeButton.classList.remove('success', 'error');
	responseViewer.style.display = 'block';
	responseHeader.className = 'response-header';
	responseHeader.textContent = 'Running';
	responseContent.textContent = 'Waiting for the server…';
	responseViewer.scrollIntoView({ block: 'nearest' });

	send('executeTool', data);
}

function retryTool() {
	if (!lastToolPayload) {
		return;
	}
	submitToolPayload(lastToolPayload);
}

function showToolModal(toolName, fields) {
	const modal = document.getElementById('toolModal');
	const modalTitle = document.getElementById('modalTitle');
	const toolFields = document.getElementById('toolFields');
	const responseViewer = document.getElementById('responseViewer');
	const responseContent = document.getElementById('responseContent');
	fields = Array.isArray(fields) ? fields : [];

	// Reset the form and response viewer
	toolFields.replaceChildren();
	responseViewer.style.display = 'none';
	responseContent.textContent = '';
	const executeButton = document.getElementById('executeButton');
	executeButton.disabled = false;
	executeButton.textContent = 'Execute';
	executeButton.classList.remove('success', 'error');
	const responseHeader = document.getElementById('responseHeader');
	responseHeader.className = 'response-header';
	responseHeader.textContent = '';
	document.getElementById('copyButton').style.display = 'none';
	document.getElementById('rawMode').checked = false;
	document.getElementById('rawArgs').value = '';
	lastToolPayload = null;
	clearToolErrors();
	hideToolError();

	modalTitle.textContent = 'Execute ' + toolName;
	fields.forEach(field => toolFields.appendChild(createToolField(field)));
	toggleRawMode();

	// Handle form submission
	const form = document.getElementById('toolForm');
	form.onsubmit = async (e) => {
		e.preventDefault();

		const raw = document.getElementById('rawMode').checked;
		const data = { toolName: toolName };
		if (raw) {
			data.mode = 'raw';
			data.text = document.getElementById('rawArgs').value;
		} else {
			data.mode = 'form';
			data.values = {};
			fields.forEach(field => {
				const input = document.getElementById('field-' + field.name);
				if (!input) {
					return;
				}
				data.values[field.name] = field.control === 'boolean'
					? input.checked
					: input.value;
			});
		}

		// The call can take a while, and the result renders below
		// the buttons, so show progress and keep it in view.
		clearToolErrors();
		submitToolPayload(data);
	};

	modal.style.display = 'block';
}

function closeModal() {
	const modal = document.getElementById('toolModal');
	modal.style.display = 'none';
}

// Close modal when clicking outside
window.onclick = function(event) {
	const modal = document.getElementById('toolModal');
	if (event.target === modal) {
		closeModal();
	}
}

// Pretty-print text content that is itself JSON.
function prettyText(value) {
	if (typeof value !== 'string') {
		return String(value);
	}
	try {
		return JSON.stringify(JSON.parse(value), null, 2);
	} catch {
		return value;
	}
}

function copyResult() {
	const responseContent = document.getElementById('responseContent');
	const copyButton = document.getElementById('copyButton');
	send('copyToClipboard', { text: responseContent.textContent || '' });
	copyButton.textContent = 'Copied';
	setTimeout(() => {
		copyButton.textContent = 'Copy';
	}, 1200);
}

// Tool results are usually a text content array; show that
// instead of raw JSON, and fall back to the JSON otherwise.
function formatToolResult(data) {
	if (!data) {
		return '';
	}
	if (data.success === false) {
		return data.error || 'Unknown error';
	}
	const content = data.result && data.result.content;
	if (Array.isArray(content)) {
		const text = content
			.filter(part => part && part.type === 'text')
			.map(part => prettyText(part.text))
			.join('\\n');
		if (text) {
			return text;
		}
	}
	return JSON.stringify(data.result ?? data, null, 2);
}

// Handle tool execution response
onAny(message => {
	switch (message.command) {
		case 'toolValidationErrors': {
			const executeButton = document.getElementById('executeButton');
			const responseViewer = document.getElementById('responseViewer');
			executeButton.disabled = false;
			executeButton.textContent = 'Execute';
			executeButton.classList.remove('success', 'error');
			responseViewer.style.display = 'none';
			hideToolError();
			showToolErrors(message.data?.errors || []);
			break;
		}
		case 'toolExecutionResponse': {
			const responseViewer = document.getElementById('responseViewer');
			const responseContent = document.getElementById('responseContent');
			const responseHeader = document.getElementById('responseHeader');
			const executeButton = document.getElementById('executeButton');
			const data = message.data || {};
			const failed = data.success === false
				|| (data.result && data.result.isError === true);
			const elapsed = executeStartedAt
				? ((performance.now() - executeStartedAt) / 1000).toFixed(1) + 's'
				: '';

			executeButton.disabled = false;
			executeButton.textContent = failed ? 'Failed' : 'Executed';
			executeButton.classList.toggle('success', !failed);
			executeButton.classList.toggle('error', failed);

			responseHeader.className = 'response-header ' + (failed ? 'error' : 'success');
			responseHeader.textContent = (failed ? 'Failed' : 'Success')
				+ (elapsed ? ' · ' + elapsed : '');
			if (data.success === false) {
				document.getElementById('copyButton').style.display = 'none';
				responseViewer.style.display = 'none';
				showToolError(data);
				break;
			}

			hideToolError();
			document.getElementById('copyButton').style.display = 'inline-block';
			responseViewer.style.display = 'block';
			responseContent.textContent = formatToolResult(data);
			responseViewer.scrollIntoView({ block: 'nearest' });
			break;
		}
	}
});

function applyPlatformChrome() {
	const select = document.getElementById('transportType');
	const stdio = select.querySelector('option[value="stdio"]');
	if (isWeb) {
		stdio.disabled = true;
		select.value = 'remote';
	} else {
		select.value = 'stdio';
	}
	handleTransportChange();
}

applyPlatformChrome();
restoreState();
_initialized = true;
send('ready');
['command', 'scriptArgs', 'serverUrl'].forEach(id => {
	document.getElementById(id).addEventListener('input', saveState);
});

// Inline HTML attributes resolve against window; esbuild wraps this file.
Object.assign(window, {
	addHeader,
	clearTlsFile,
	closeModal,
	connect,
	connectViaRelay,
	copyErrorCurl,
	copyResult,
	handleAuthModeChange,
	handleTransportChange,
	hideErrorCard,
	hideToolError,
	openErrorSettings,
	openRelayRepo,
	pickCommand,
	refreshAll,
	renderApps,
	pickTlsFile,
	retryConnection,
	retryTool,
	toggleRawMode,
	tlsChanged,
});
