## [1.1.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v1.0.4...v1.1.0) (2026-12-25)

### Features

* add MCP Skills support to the inspector ([#75](https://github.com/Dhananjay-JSR/mcp-inspector/issues/75)) ([19470ad](https://github.com/Dhananjay-JSR/mcp-inspector/commit/19470adad2d69469935a3f8e09da47f221a1444c))

### Bug Fixes

* keep the signal halo centered on its node ([#80](https://github.com/Dhananjay-JSR/mcp-inspector/issues/80)) ([8c4c005](https://github.com/Dhananjay-JSR/mcp-inspector/commit/8c4c005459ec586c283e7a46341db30df0085641))

## [1.0.4](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v1.0.3...v1.0.4) (2026-12-22)

### Bug Fixes

* forward RFC 9207 issuer from OAuth callbacks ([#74](https://github.com/Dhananjay-JSR/mcp-inspector/issues/74)) ([b5f29cd](https://github.com/Dhananjay-JSR/mcp-inspector/commit/b5f29cd36e99610643766f14f0b06072bc9f1f77))

## [1.0.3](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v1.0.2...v1.0.3) (2026-12-22)

### Bug Fixes

* open authorization URLs verbatim on the web ([995cd21](https://github.com/Dhananjay-JSR/mcp-inspector/commit/995cd21945ea5a41783e3ae5db2082e5f1281afe)), closes [#73](https://github.com/Dhananjay-JSR/mcp-inspector/issues/73)

## [1.0.2](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v1.0.1...v1.0.2) (2026-12-20)

### Bug Fixes

* scope OAuth credentials by the full server URL ([#65](https://github.com/Dhananjay-JSR/mcp-inspector/issues/65)) ([f987042](https://github.com/Dhananjay-JSR/mcp-inspector/commit/f987042ba66a7b905f217b1583f2cf335833720e))

## [1.0.1](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v1.0.0...v1.0.1) (2026-12-03)

### Bug Fixes

* render Apps with external resources ([#59](https://github.com/Dhananjay-JSR/mcp-inspector/issues/59)) ([5f299b9](https://github.com/Dhananjay-JSR/mcp-inspector/commit/5f299b9ce74918f9befddb5888df0967d1995401))

## [1.0.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.9.0...v1.0.0) (2026-12-02)

### ⚠ BREAKING CHANGES

* Apps are grouped by ui:// and require an explicit
execution context; rendering no longer runs a tool. CLI `apps render`
no longer accepts `--args` without `--run`, and View checks require the
new render pipeline.

* feat(cli): add source installers for macOS and Windows

Add install-cli.sh and install-cli.ps1. They clone or update a managed
checkout, build the CLI, and install a mcp-inspector command in the
user's bin directory. Re-running the installer updates the checkout.
Document the one-liners in the README.
* agent-first MCP Apps checker (#48)

### Features

* add MCP Apps findings and View render to the inspector ([#51](https://github.com/Dhananjay-JSR/mcp-inspector/issues/51)) ([f2619a1](https://github.com/Dhananjay-JSR/mcp-inspector/commit/f2619a1afc88ac13b5d1856e6904b61e6656a335))
* agent-first MCP Apps checker ([#48](https://github.com/Dhananjay-JSR/mcp-inspector/issues/48)) ([7821fe7](https://github.com/Dhananjay-JSR/mcp-inspector/commit/7821fe7706d0ff4c4925d083e904963d7052b8bd))
* **render:** headless View checks and screenshot ([#49](https://github.com/Dhananjay-JSR/mcp-inspector/issues/49)) ([827eed5](https://github.com/Dhananjay-JSR/mcp-inspector/commit/827eed52c8c8db755b312c5a517c2e2280d2cc20))

## [0.9.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.8.0...v0.9.0) (2026-11-06)

### Features

* add classified error cards with retry actions ([158f5be](https://github.com/Dhananjay-JSR/mcp-inspector/commit/158f5be6943aa3756b91b314ba73d02dd7e689d8))

### Bug Fixes

* clarify when OAuth sign-in opens a browser ([8d1470d](https://github.com/Dhananjay-JSR/mcp-inspector/commit/8d1470df13ac8620ee76f1b909b2a31775658256))
* keep SDK HTTP status codes in error cards ([c58333a](https://github.com/Dhananjay-JSR/mcp-inspector/commit/c58333a09a6a78e22b235185715f680df7c61c17))
* report OAuth discovery failures as authentication ([a33878b](https://github.com/Dhananjay-JSR/mcp-inspector/commit/a33878bd0bed79e63d1049f7adb32a3a64a8248d))

## [0.8.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.7.2...v0.8.0) (2026-11-02)

### Features

* render typed schema forms for tool arguments ([6c5be2a](https://github.com/Dhananjay-JSR/mcp-inspector/commit/6c5be2a5955bb00c1cd7610d19905d2a4c51c040))

## [0.7.2](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.7.1...v0.7.2) (2026-11-01)

### Bug Fixes

* restore web OAuth callbacks and failure notifications ([35406da](https://github.com/Dhananjay-JSR/mcp-inspector/commit/35406da14c0cc794835bfc5544e9960af5a22f90))

## [0.7.1](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.7.0...v0.7.1) (2026-11-01)

### Bug Fixes

* bring the README up to date for TLS and current limits ([9f87625](https://github.com/Dhananjay-JSR/mcp-inspector/commit/9f87625dff0e7ca87a8fd37a4406e7f8ba28f2a9))

## [0.7.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.6.0...v0.7.0) (2026-11-01)

### Features

* add TLS file pickers to the inspector panel ([1d3f07b](https://github.com/Dhananjay-JSR/mcp-inspector/commit/1d3f07b802595ed5cd87a72c6ee318466cdc25f9))

## [0.6.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.5.1...v0.6.0) (2026-11-01)

### Features

* support private CAs and client certificates ([637039d](https://github.com/Dhananjay-JSR/mcp-inspector/commit/637039dbc64e90c88c593fd00579acebcdd1e422))

## [0.5.1](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.5.0...v0.5.1) (2026-11-01)

### Bug Fixes

* bundle the extension and shrink the VSIX ([8450044](https://github.com/Dhananjay-JSR/mcp-inspector/commit/8450044a069828816e13530f0e4ae70655e5390f))

## [0.5.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.4.0...v0.5.0) (2026-11-01)

### Features

* **auth:** add a shared OAuth provider and callbacks ([b27a196](https://github.com/Dhananjay-JSR/mcp-inspector/commit/b27a196572ef411deab0b2d62e6f4d35d1d29f32))
* **transport:** sign in to OAuth-protected servers ([88ca6fa](https://github.com/Dhananjay-JSR/mcp-inspector/commit/88ca6fab38e9ace4b66b4cd3a4d16acb68cbdde4))
* **ui:** choose sign-in or a static token ([493db1e](https://github.com/Dhananjay-JSR/mcp-inspector/commit/493db1e43456a83dad7eb926cc762cfdd8bb735b))
* **ui:** pretty-print results and copy them ([c353a2f](https://github.com/Dhananjay-JSR/mcp-inspector/commit/c353a2ff18ec6f4f3d675c3a2be24df2a9f77ba2))
* **ui:** show tool execution progress and results ([7d7aed0](https://github.com/Dhananjay-JSR/mcp-inspector/commit/7d7aed0e495451f04418d44f15b928924ec7c76c))

### Bug Fixes

* **auth:** keep the web OAuth callback valid ([f065fe2](https://github.com/Dhananjay-JSR/mcp-inspector/commit/f065fe21fb37940a01d96910c13c5609d7084137))
* **ui:** drop duplicate connection notifications ([a3dcb43](https://github.com/Dhananjay-JSR/mcp-inspector/commit/a3dcb4301982131d42e1fdb54167c3269542ebb6))
* **ui:** escape the newline in the webview result renderer ([7a03133](https://github.com/Dhananjay-JSR/mcp-inspector/commit/7a03133e313e0db593bbd3d976fb6ee663307aba))

## [0.4.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.3.1...v0.4.0) (2026-11-01)

### Features

* detect Streamable HTTP or SSE automatically ([#33](https://github.com/Dhananjay-JSR/mcp-inspector/issues/33)) ([127e881](https://github.com/Dhananjay-JSR/mcp-inspector/commit/127e8813652d58222468de7433df669f11949f59))

## [0.3.1](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.3.0...v0.3.1) (2026-11-01)

### Bug Fixes

* explain 404 and 405 connection failures ([#32](https://github.com/Dhananjay-JSR/mcp-inspector/issues/32)) ([40d8c56](https://github.com/Dhananjay-JSR/mcp-inspector/commit/40d8c56154456cc8f92e70d14aa2afcf1bdc93fa))

## [0.3.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.2.1...v0.3.0) (2026-11-01)

### Features

* connect to Streamable HTTP servers ([fbf8b4f](https://github.com/Dhananjay-JSR/mcp-inspector/commit/fbf8b4ff828137c4837bf7dd720c34afe943b864)), closes [#5](https://github.com/Dhananjay-JSR/mcp-inspector/issues/5) [#5](https://github.com/Dhananjay-JSR/mcp-inspector/issues/5)
* send custom headers with remote connections ([cf3cd90](https://github.com/Dhananjay-JSR/mcp-inspector/commit/cf3cd90843a809080dbdd10ee7e87f8456e47d36)), closes [#5](https://github.com/Dhananjay-JSR/mcp-inspector/issues/5)
* **ui:** rebuild the panel and add a STDIO file picker ([b870f5c](https://github.com/Dhananjay-JSR/mcp-inspector/commit/b870f5c083604400472581be445f054ab01c3ccb))

### Bug Fixes

* keep the connection form when the panel is hidden ([b819948](https://github.com/Dhananjay-JSR/mcp-inspector/commit/b819948024ade703e4d288291ef75651b16ac967)), closes [#5](https://github.com/Dhananjay-JSR/mcp-inspector/issues/5)
* **web:** report a blocked request without the raw fetch noise ([c056375](https://github.com/Dhananjay-JSR/mcp-inspector/commit/c05637521c99bf375511c71663fa26edad8d86ca))

## [0.2.1](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.2.0...v0.2.1) (2026-11-01)

### Bug Fixes

* simplify the CORS failure message ([#29](https://github.com/Dhananjay-JSR/mcp-inspector/issues/29)) ([e146730](https://github.com/Dhananjay-JSR/mcp-inspector/commit/e14673082a822472abb514a46b1f2822e72e37de))

## [0.2.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.1.0...v0.2.0) (2026-11-01)

### Features

* offer the relay after a failed web connection ([#28](https://github.com/Dhananjay-JSR/mcp-inspector/issues/28)) ([797eb4f](https://github.com/Dhananjay-JSR/mcp-inspector/commit/797eb4fe7c7b002d6067903de7f0fb8430186b99))

## [0.1.0](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.0.4...v0.1.0) (2026-11-01)

### Features

* support VS Code for the Web with SSE ([#27](https://github.com/Dhananjay-JSR/mcp-inspector/issues/27)) ([af34f7c](https://github.com/Dhananjay-JSR/mcp-inspector/commit/af34f7c5a63a6869075396115671d6fd5650b8e9))

## [0.0.4](https://github.com/Dhananjay-JSR/mcp-inspector/compare/v0.0.3...v0.0.4) (2026-11-01)

### Bug Fixes

* **ci:** run the release workflow on node 22 ([#15](https://github.com/Dhananjay-JSR/mcp-inspector/issues/15)) ([01c8392](https://github.com/Dhananjay-JSR/mcp-inspector/commit/01c83920067ff3391e8c38c63908c092712619e6))

# Change Log

All notable changes to the "mcp--inspector" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.0.1] - 2025-03-29

- Initial release
- Tool List Support
- Transport Support (STDIO / SSE)

## [0.0.2] - 2025-03-29

- Tool Execution and Viewer Support
