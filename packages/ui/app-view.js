import { onAny, send } from "./bridge.js";
import { disposeView, mountView } from "./view-host.js";

const container = document.getElementById("appView");
const status = document.getElementById("appStatus");

function setStatus(text, failed) {
	status.textContent = text;
	status.className = "app-view-status" + (failed ? " fail" : "");
}

onAny((message) => {
	if (message.command !== "appsRender") {
		return;
	}

	const data = message.data;
	if (!data) {
		disposeView();
		setStatus("No MCP App selected.", true);
		return;
	}

	setStatus(
		data.execution
			? `${data.execution.toolName} · execution ${data.execution.id}`
			: 'No execution context',
	);
	mountView(container, {
		html: data.html,
		csp: data.csp,
		execution: data.execution,
		args: data.args,
		result: data.result,
		onIssue: (kind, issue) => {
			if (kind === "error") {
				setStatus(`View error: ${(issue && issue.message) || "unknown"}`, true);
			} else if (kind === "csp") {
				setStatus(
					`CSP blocked: ${(issue && issue.violatedDirective) || "resource"}`,
					true,
				);
			} else if (kind === "tool") {
				setStatus(
					`Tool call rejected: ${(issue && issue.message) || "unknown"}`,
					true,
				);
			} else if (kind === "request") {
				setStatus(
					`Request rejected: ${(issue && issue.message) || "unknown"}`,
					true,
				);
			}
		},
	});
});

send("ready");
