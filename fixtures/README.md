# MCP App fixtures

Every fixture is a zero-dependency stdio MCP server. `_shared/app-server.mjs`
implements the good path; each fixture overrides exactly one thing a check
should catch.

| Fixture | Breaks | Check |
| --- | --- | --- |
| `good-dice` | nothing | baseline |
| `wrong-mime` | `resources/read` returns `text/html` | APP004 |
| `no-ui-declaration` | tool has no `_meta.ui` | APP001 |
| `legacy-only` | only `_meta["ui/resourceUri"]` | APP002 |
| `bad-uri` | resource URI is not `ui://` | APP005 |
| `no-ping` | `ping` returns an error | APP007 |
| `meta-in-structured` | `_meta` inside `structuredContent` | APP006 |
| `no-ui-capability-gate` | UI only when the extension is advertised | APP008 |
| `cdn-script` | View loads a script from `esm.sh` | APP009 |
| `external-origin` | View loads fonts from another origin | APP010 |
| `resource-csp` | resource-level CSP allows `esm.sh`; View also loads `evil.example` | APP010 (`evil.example` only) |
| `resource-csp-clean` | resource-level CSP allows every external origin | none |
| `dotted-name` | tool name contains `.` | APP011 |
| `no-text-content` | result has no text fallback | APP012 |
| `no-structured-content` | result has only text | APP013 |
| `invalid-visibility` | `visibility: ["llm"]` | APP014 |
| `app-only` | `visibility: ["app"]` | hidden from the model, callable by the View |
| `model-only` | `visibility: ["model"]` | View `tools/call` is rejected |
| `empty-html` | `resources/read` returns empty HTML | APP003 |

More fixtures land with `VIEW001`–`VIEW010`; each one will get its own
`server.mjs` and, where needed, a `view.html`.

## HTTP fixture

`http-dice` serves the same dice app over stateless Streamable HTTP with CORS,
so the web extension tests can connect from a browser:

```bash
node fixtures/http-dice/server.mjs --port 3979
```

`scripts/test-web.mjs` starts it automatically before `vscode-test-web`.

For a static-header test, require a bearer token:

```bash
node fixtures/http-dice/server.mjs --port 3979 --token dev-secret
```

Then use **Remote (URL)** `http://127.0.0.1:3979/mcp`, **Static header / token**,
and `Authorization: Bearer dev-secret`. Without the header the server returns
`401` with `WWW-Authenticate: Bearer`.

## OAuth fixture

`oauth-dice` serves the dice app over HTTPS with OAuth 2.1: protected-resource
metadata, authorization-server metadata, dynamic client registration, an
authorizing `/authorize` that redirects with a code, a `/token` endpoint that
verifies PKCE S256, and refresh tokens. It reuses the test certificates in
`src/test/fixtures/tls/` (the server cert covers `127.0.0.1`):

```bash
node fixtures/oauth-dice/server.mjs --port 3981
```

Connect with **Remote (URL)** `https://127.0.0.1:3981/mcp`, **Automatic (OAuth
2.0 sign-in)**, and Certificate authority `src/test/fixtures/tls/ca.crt`.
Without a token `/mcp` answers `401` with `WWW-Authenticate: Bearer
resource_metadata="…"` so the inspector runs the real discovery and sign-in
flow.

`scripts/e2e.mjs --surface desktop` signs in against this fixture, expires the
access token (`POST /__expire`), clicks Refresh so the client performs a real
`refresh_token` grant (verified through `GET /__stats`), then runs the full
flow: tool, execution, render, run & render, protocol. It also checks token
reuse; `--surface web` covers static bearer auth. Set
`E2E_REAL_OAUTH_URL=https://mcp.linear.app/mcp` to also open the authorize URL
of a real public OAuth-protected server (no account needed — the flow stops at
the browser step).

## Run

```bash
node fixtures/smoke.mjs
# or
yarn fixtures:smoke
```

The smoke runner speaks newline-delimited JSON-RPC over stdin/stdout. It does
not need the extension, a browser, or a network.

The preflight checks run against these fixtures from the test suite:

```bash
yarn test
```

## Wire log

Set `FIXTURE_LOG` to capture both directions in a readable file:

```bash
FIXTURE_LOG=/tmp/good-dice.log node fixtures/good-dice/server.mjs
```

`stdout` is the protocol; logs never go there.
