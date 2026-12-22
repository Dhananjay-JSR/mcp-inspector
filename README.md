<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://github.com/Dhananjay-JSR/mcp-inspector/raw/HEAD/resources/icon-black.png" width="200" height="200">
    <source media="(prefers-color-scheme: light)" srcset="https://github.com/Dhananjay-JSR/mcp-inspector/raw/HEAD/resources/icon-white.png" width="200" height="200">
    <img alt="MCP Inspector" src="https://github.com/Dhananjay-JSR/mcp-inspector/raw/HEAD/resources/icon-black.png" width="200" height="200">
  </picture>
  <h1>MCP Inspector</h1>
</div>

[![CI](https://github.com/Dhananjay-JSR/mcp-inspector/actions/workflows/ci.yml/badge.svg)](https://github.com/Dhananjay-JSR/mcp-inspector/actions/workflows/ci.yml)
[![Conventional Commits](https://github.com/Dhananjay-JSR/mcp-inspector/actions/workflows/commitlint.yml/badge.svg)](https://github.com/Dhananjay-JSR/mcp-inspector/actions/workflows/commitlint.yml)
[![CodeQL](https://github.com/Dhananjay-JSR/mcp-inspector/actions/workflows/codeql.yml/badge.svg)](https://github.com/Dhananjay-JSR/mcp-inspector/actions/workflows/codeql.yml)
[![Marketplace](https://vsmarketplacebadges.dev/version/DhananjaySenday.mcp--inspector.svg)](https://marketplace.visualstudio.com/items?itemName=DhananjaySenday.mcp--inspector)
[![Installs](https://vsmarketplacebadges.dev/installs/DhananjaySenday.mcp--inspector.svg)](https://marketplace.visualstudio.com/items?itemName=DhananjaySenday.mcp--inspector)

Inspect, debug and interact with [Model Context Protocol](https://modelcontextprotocol.io)
servers without leaving Visual Studio Code. MCP Inspector connects to a server,
lists the tools it exposes, and lets you run them with your own arguments — no
separate inspector process required.

**[Install from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=DhananjaySenday.mcp--inspector)** ·
[Website](https://dhananjay-jsr.github.io/mcp-inspector/) ·
[Headless CLI](#for-agents-and-ci)

![MCP Inspector — Every request, visible inside your editor](https://github.com/Dhananjay-JSR/mcp-inspector/raw/HEAD/site/assets/og.png)

## Features

- Connect to a local server over **STDIO**, or to a remote URL with automatic **Streamable HTTP → SSE** detection
- Reach servers behind a **private CA** or **mutual TLS** with built-in certificate pickers (desktop)
- Sign in to OAuth-protected servers in the desktop app or VS Code for the Web, with tokens kept in VS Code SecretStorage
- Add custom headers per server, including `Authorization: Bearer …` tokens
- Pick a server script with the native file dialog, or type a command such as `npx`
- Browse every tool a server exposes, including its input schema
- See MCP Apps badges and preflight findings, run tools independently, and render a View with an optional execution context
- Execute tools with typed schema fields (text, number, boolean, enum, JSON), a raw-JSON mode, live progress, elapsed time, pretty-printed JSON results, and one-click copy
- Diagnose failures with classified error cards — endpoint/command, DNS, TLS, CORS, auth, network, protocol, or tool — with **Retry**, **Open settings**, **Copy curl**, and **Use relay** where they apply
- Launch from the activity-bar view or the Command Palette, and inspect in a full panel
- Run in the desktop app and in VS Code for the Web, with a relay fallback when a server blocks the browser origin

## MCP Inspector for VS Code vs. standalone MCP Inspector

The standalone [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
is a separate browser/CLI tool for quick protocol probes. This extension keeps
the inspector inside your editor and adds MCP Apps, history, TLS and CI support.

| | This extension | Standalone MCP Inspector |
| --- | --- | --- |
| Where it runs | VS Code panel on desktop and in `vscode.dev` | Separate browser or CLI process |
| MCP Apps preflight and in-editor rendering | Yes | — |
| Execution history and protocol drawer | Yes | — |
| Private CA and mutual TLS pickers | Yes (desktop) | — |
| Built-in CORS/OAuth relay for VS Code for the Web | Yes | — |
| Headless CLI for CI and agents (`mcp-inspector`) | Yes | Separate tooling |

## For agents and CI

The same core ships as `mcp-inspector`, a headless checker. It asks whether a
server's MCP Apps metadata will render *before* a host tries, and it never
opens a browser.

Until the npm package is published, install it from GitHub:

```bash
curl -fsSL https://raw.githubusercontent.com/Dhananjay-JSR/mcp-inspector/main/scripts/install-cli.sh | bash
```

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/Dhananjay-JSR/mcp-inspector/main/scripts/install-cli.ps1 | iex
```

The installer keeps a checkout in `~/.mcp-inspector/src`, builds the CLI, and
writes `mcp-inspector` to `~/.local/bin` (macOS/Linux) or
`%USERPROFILE%\.mcp-inspector\bin` (Windows). Re-run it to update. Override the
location with `MCP_INSPECTOR_HOME` or `MCP_INSPECTOR_BIN_DIR`, or pin a tag with
`MCP_INSPECTOR_REF=v1.0.0`.

```bash
mcp-inspector apps check 'stdio:"node ./server.mjs"'
mcp-inspector apps check https://example.com/mcp --json
mcp-inspector tools list 'stdio:"node ./server.mjs"'
mcp-inspector apps render 'stdio:"node ./server.mjs"' --out ./render
mcp-inspector resources read https://example.com/mcp --uri ui://app/view.html
```

- `apps check` runs `APP001`–`APP015` and compares both handshakes: with and
  without `io.modelcontextprotocol/ui`. `--call-tools` also exercises
  `tools/call`, which turns on the result checks.
- `apps render` mounts a View **without calling a tool** by default. Use
  `--execution <id>`, `--latest`, or `--random` to render with a saved
  execution, or `--run --args '<json>'` (with `--yes` in non-interactive
  terminals) to execute explicitly. Rendering never repeats a saved execution.
  It needs Chromium: `npx playwright install chromium`. The other commands do
  not need a browser.
- `tools call` saves every execution. `executions list` shows them. The history
  lives in `~/.mcp-inspector/executions.json`; set `MCP_INSPECTOR_HISTORY` to
  use another file.
- Output is JSON when stdout is not a TTY. Force it with `--json`, ask for a
  human summary with `--pretty`, or stream every wire message with `--ndjson`.
- Exit codes: `0` clean, `1` error findings, `2` could not connect, `3` usage.
- Every document has a `schema` field such as
  `mcp-inspector/apps-check@1`. `mcp-inspector schema apps check` prints its
  JSON schema, and `--help --json` describes the commands for an agent.
- Headers: `--header 'Authorization: Bearer …'`, or
  `MCP_INSPECTOR_HEADER_AUTHORIZATION=…` in the environment.
- Agent-readable docs: [llms.txt](https://dhananjay-jsr.github.io/mcp-inspector/llms.txt)
  (quick summary) and [llms-full.txt](https://dhananjay-jsr.github.io/mcp-inspector/llms-full.txt)
  (commands, JSON schemas, protocol surface and limitations).

## Installation

Install **MCP Inspector** from the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=DhananjaySenday.mcp--inspector),
or download the latest `.vsix` from
[GitHub Releases](https://github.com/Dhananjay-JSR/mcp-inspector/releases) and run:

```bash
code --install-extension mcp-inspector-<version>.vsix
```

See [CHANGELOG.md](https://github.com/Dhananjay-JSR/mcp-inspector/blob/main/CHANGELOG.md)
for release notes.

## Usage

1. Select the **MCP Inspector** icon in the activity bar.
2. Run the **Create New MCP Request** command from the Command Palette.
3. Choose the server type:
   - **Local (STDIO)** — pick the server script with **Browse…**, or type a command such as `npx`, then add arguments
   - **Remote (URL)** — enter the endpoint, for example `https://example.com/mcp`
4. Choose how to authenticate:
   - **Automatic (browser sign-in)** — if the server answers `401`, the inspector opens its sign-in page
   - **Static header / token** — add an `Authorization` header below; no sign-in flow starts
5. **Remote, desktop only:** if the server uses a private CA or mutual TLS,
   open the **TLS** section under **Headers** and use **Browse…** for the CA
   bundle, client certificate, and key. The paths are saved automatically.
6. After connecting, **Tools** run independently with **Run**. A tool that
   declares a View gets an **MCP App ↗** link.
7. **MCP Apps** has one card per `ui://` resource and lists every associated
   tool. **Render here** / **Open beside** mount the View without running a
   tool. **Run & render** on a tool runs it once and renders the View with that
   result. **Initial context** can reuse a previous execution without running
   the tool again.
8. **Executions** keeps arguments, results, status, source and duration.
   **Protocol** shows the actual server and View messages, grouped by lifecycle
   or as a raw chronological stream.

Remote endpoints are tried as Streamable HTTP first, then SSE. A URL ending in
`/sse` is tried as SSE first. The status line names the transport that worked.

Header values are kept in memory for the session and are not written to workspace
storage, so header values do not end up on disk.

### OAuth sign-in

Some remote servers answer `401` and require OAuth. Connect as usual: the
inspector opens the server's sign-in page, waits for the redirect, and retries
the connection when you finish. To skip sign-in, select **Authentication** →
**Static header / token** and add an `Authorization: Bearer …` header.

Client registrations, PKCE verifiers, and tokens are kept in VS Code
SecretStorage, scoped to the server's origin and path. They are never written to
workspace files or webview state.

In VS Code for the Web, the server's OAuth endpoints must allow the editor's
origin via CORS. If they do not, the built-in relay can proxy them; while
proxying it can see the authorization code and token response but does not store
or log them. See [WEB.md](https://github.com/Dhananjay-JSR/mcp-inspector/blob/main/WEB.md) for the relay flow, required CORS headers, and
the static-token alternative.

## Private CAs and client certificates

Remote servers that use a certificate from a private CA, or that require mutual
TLS (mTLS), work in the desktop app. Open the **TLS** section under **Headers**
and use **Browse…** for each file. The chosen paths are saved to settings, so
they persist across sessions and stay visible in the Settings UI.

| Setting | Purpose |
| --- | --- |
| `mcp--inspector.tls.caFile` | CA bundle (PEM) the server chain is verified against |
| `mcp--inspector.tls.clientCertFile` | Client certificate (PEM) for mTLS |
| `mcp--inspector.tls.clientKeyFile` | Private key (PEM) for the client certificate |

Example in `settings.json`:

```json
{
  "mcp--inspector.tls.caFile": "/home/me/certs/internal-ca.pem",
  "mcp--inspector.tls.clientCertFile": "/home/me/certs/client.pem",
  "mcp--inspector.tls.clientKeyFile": "/home/me/certs/client-key.pem"
}
```

Only paths are stored. Certificate and key contents are read from disk when a
connection starts and are never written to settings, workspace files, or
SecretStorage. Server verification is never disabled: a private CA widens what
is trusted, and an unconfigured server still fails.

The client certificate and key must be set together. TLS settings apply to
Streamable HTTP, SSE, and the OAuth discovery and token requests those
transports make.

These settings are desktop-only. In VS Code for the Web, the browser owns the
TLS handshake: it trusts the operating system's certificate store and can offer
a client certificate already installed there, but a web extension cannot supply
a CA bundle or key file. See
[WEB.md](https://github.com/Dhananjay-JSR/mcp-inspector/blob/main/WEB.md).

## Commands

| Command | Description |
| --- | --- |
| `mcp--inspector.createNewRequest` | Open the MCP Inspector panel and start a new request |

## Requirements

- Visual Studio Code `1.98.0` or newer

## VS Code for the Web

MCP Inspector works in `vscode.dev` and `github.dev` for remote servers, using
the same automatic Streamable HTTP / SSE detection. OAuth sign-in works there
too; STDIO requires the desktop app or Codespaces.

If a server does not allow the browser origin, the inspector offers the
open-source relay at `https://mcp-relay.dhananjaay.dev`. See [WEB.md](https://github.com/Dhananjay-JSR/mcp-inspector/blob/main/WEB.md) for
CORS requirements, relay usage, localhost notes, and troubleshooting.

## FAQ

### What is MCP Inspector?

MCP Inspector is a Visual Studio Code extension and CLI for inspecting Model Context Protocol (MCP) servers. It connects to a server, lists its tools and MCP Apps, runs tools with your own arguments, and shows the MCP protocol messages exchanged.

### How do I debug an MCP server in VS Code?

Install MCP Inspector from the VS Code Marketplace, open the MCP Inspector panel, choose **Local (STDIO)** or **Remote (URL)**, connect, then run tools and open the protocol drawer. Connection errors such as CORS, auth, DNS and TLS are classified in the panel.

### How is this different from the standalone MCP Inspector?

This inspector runs inside VS Code and `vscode.dev`, so you stay in your editor. It adds MCP Apps checks and in-editor rendering, execution history, classified error cards, static headers, private CA/mTLS support, a web relay, and a headless CLI for CI and agents.

### Does MCP Inspector work in VS Code for the Web?

Yes. It runs in `vscode.dev` and `github.dev` for remote servers over Streamable HTTP and SSE, including OAuth-protected servers. STDIO is only available on desktop or in Codespaces.

### How do I test or render MCP Apps?

Tools that declare a UI resource get an MCP App badge. The MCP Apps section checks the App metadata and can render a View with no execution context, with a saved execution, or after running the tool with **Run & render**.

### Does it support OAuth-protected MCP servers?

Yes. When a server answers `401` and advertises OAuth metadata, MCP Inspector discovers the authorization server, registers a client with PKCE, opens the sign-in page and retries with the token. It also supports static `Authorization` headers.

### Is MCP Inspector free and open source?

Yes. The extension and CLI are MIT-licensed open source. Source code and issues are on [GitHub](https://github.com/Dhananjay-JSR/mcp-inspector).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](https://github.com/Dhananjay-JSR/mcp-inspector/blob/main/CONTRIBUTING.md) for local setup,
commit conventions, and the pull request process.

## Known limitations

- TLS settings are desktop-only. In VS Code for the Web the browser owns the
  TLS handshake, so a private CA or client certificate cannot be supplied.
- STDIO servers require the desktop app or Codespaces.
- OAuth-protected servers in VS Code for the Web must allow the editor origin,
  or be used through the relay.
- Tool forms map top-level properties. Nested objects and arrays are edited as
  JSON, and `oneOf`/`anyOf` schemas fall back to a text field.
- One server connection at a time; multi-server workspaces are not supported yet.
- Tools are listed and called; prompts and resources are not exposed yet.

Report bugs and feature requests on the
[GitHub issue tracker](https://github.com/Dhananjay-JSR/mcp-inspector/issues).

## License

[MIT](https://github.com/Dhananjay-JSR/mcp-inspector/blob/main/LICENSE)

## Author

**Dhananjay Senday**

- Website: [https://dhananjaay.dev](https://dhananjaay.dev)
- Email: [hello@dhananjaay.dev](mailto:hello@dhananjaay.dev)

**Enjoy!**
