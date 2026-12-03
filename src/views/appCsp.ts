/**
 * Builds the Content-Security-Policy for the dedicated App webview.
 *
 * The App itself runs in a srcdoc iframe, but that iframe inherits the
 * parent webview policy. The parent therefore has to allow the resource and
 * connect domains the server declared in `_meta.ui.csp`.
 */

interface AppCsp {
	connectDomains?: unknown;
	resourceDomains?: unknown;
	frameDomains?: unknown;
	baseUriDomains?: unknown;
}

function origins(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}

	const found = new Set<string>();
	for (const entry of value) {
		if (typeof entry !== "string") {
			continue;
		}
		if (entry === "*") {
			found.add("*");
			continue;
		}
		try {
			const url = new URL(entry);
			if (
				url.protocol === "https:" ||
				url.protocol === "http:" ||
				url.protocol === "wss:" ||
				url.protocol === "ws:"
			) {
				found.add(url.origin);
			}
		} catch {
			// Ignore malformed entries instead of injecting them into the policy.
		}
	}
	return [...found];
}

export function cspDomains(csp: unknown) {
	const value = (csp && typeof csp === "object" ? csp : {}) as AppCsp;
	return {
		connect: origins(value.connectDomains),
		resource: origins(value.resourceDomains),
		frame: origins(value.frameDomains),
		base: origins(value.baseUriDomains),
	};
}

export function hasCspDomains(csp: unknown): boolean {
	const domains = cspDomains(csp);
	return (
		domains.connect.length + domains.resource.length + domains.frame.length + domains.base.length >
		0
	);
}

export function appWebviewCsp(cspSource: string, csp: unknown): string {
	const domains = cspDomains(csp);
	const resource = domains.resource.length ? ` ${domains.resource.join(" ")}` : "";
	const connect = [...new Set([...domains.connect, ...domains.resource])];
	const connectSource = connect.length ? connect.join(" ") : "'none'";
	const frame = domains.frame.length ? ` ${domains.frame.join(" ")}` : "";
	const base = domains.base.length ? domains.base.join(" ") : "'none'";

	return [
		"default-src 'none'",
		`img-src ${cspSource} data:${resource}`,
		`style-src ${cspSource} 'unsafe-inline'${resource}`,
		`script-src ${cspSource} 'unsafe-inline'${resource}`,
		`font-src ${cspSource}${resource}`,
		`connect-src ${connectSource}`,
		`frame-src 'self' about: data: blob:${frame}`,
		`base-uri ${base}`,
	].join("; ") + ";";
}
