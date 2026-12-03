import * as assert from "assert";
import { appWebviewCsp, hasCspDomains } from "../views/appCsp";

suite("App webview CSP", () => {
	test("allows the declared resource and connect origins", () => {
		const policy = appWebviewCsp("vscode-resource://panel", {
			resourceDomains: ["https://esm.sh"],
			connectDomains: ["wss://socket.example"],
			frameDomains: ["https://frame.example"],
			baseUriDomains: ["https://base.example"],
		});

		assert.match(
			policy,
			/script-src vscode-resource:\/\/panel 'unsafe-inline' https:\/\/esm\.sh/,
		);
		const connect = new Set(
			(policy.match(/connect-src ([^;]+)/)?.[1] ?? "").split(/\s+/),
		);
		assert.ok(connect.has("https://esm.sh"), policy);
		assert.ok(connect.has("wss://socket.example"), policy);
		assert.match(policy, /frame-src 'self' about: data: blob: https:\/\/frame\.example/);
		assert.match(policy, /base-uri https:\/\/base\.example/);
	});

	test("drops malformed and non-network origins", () => {
		const policy = appWebviewCsp("vscode-resource://panel", {
			resourceDomains: ["https://esm.sh", "not a url", "javascript:alert(1)"],
		});

		assert.match(policy, /https:\/\/esm\.sh/);
		assert.doesNotMatch(policy, /javascript:/);
		assert.doesNotMatch(policy, /not a url/);
	});

	test("honors a wildcard resource domain", () => {
		const policy = appWebviewCsp("vscode-resource://panel", {
			resourceDomains: ["*"],
		});

		assert.match(policy, /script-src vscode-resource:\/\/panel 'unsafe-inline' \*/);
	});

	test("keeps a locked-down policy when no domains are declared", () => {
		const policy = appWebviewCsp("vscode-resource://panel", {});

		assert.match(policy, /connect-src 'none';/);
		assert.match(policy, /base-uri 'none';/);
		assert.strictEqual(hasCspDomains({}), false);
		assert.strictEqual(hasCspDomains(null), false);
		assert.strictEqual(hasCspDomains({ resourceDomains: ["https://esm.sh"] }), true);
	});
});
