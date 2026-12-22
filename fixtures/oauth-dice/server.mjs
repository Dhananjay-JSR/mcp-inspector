import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { fileURLToPath } from "node:url";

const VIEW = new URL("../good-dice/view.html", import.meta.url);
const UI_URI = "ui://dice/view.html";
const MIME = "text/html;profile=mcp-app";
const TLS = new URL("../../src/test/fixtures/tls/", import.meta.url);

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const port = Number(arg("port", process.env.PORT || 3981));
const base = () => `https://127.0.0.1:${port}`;

const TOOL = {
  name: "roll_dice",
  description: "Roll a dice and show the result in an interactive UI.",
  inputSchema: {
    type: "object",
    properties: { sides: { type: "number", default: 6 } },
  },
  _meta: { ui: { resourceUri: UI_URI }, "ui/resourceUri": UI_URI },
};

function handle(method, params) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: params?.protocolVersion ?? "2025-11-25",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "oauth-dice", version: "1.0.0" },
      };
    case "tools/list":
      return { tools: [TOOL] };
    case "resources/list":
      return { resources: [{ uri: UI_URI, name: "Dice View", mimeType: MIME }] };
    case "resources/read":
      return {
        contents: [
          { uri: UI_URI, mimeType: MIME, text: readFileSync(VIEW, "utf8") },
        ],
      };
    case "tools/call": {
      const sides = params?.arguments?.sides ?? 6;
      const value = 1 + Math.floor(Math.random() * sides);
      return {
        content: [{ type: "text", text: `Rolled a ${value} (d${sides})` }],
        structuredContent: { value, sides },
      };
    }
    case "ping":
      return {};
    default:
      throw new Error(`Method not found: ${method}`);
  }
}

function reply(message) {
  try {
    return { jsonrpc: "2.0", id: message.id, result: handle(message.method, message.params) };
  } catch (error) {
    return {
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32603, message: "Internal error" },
    };
  }
}

function sendJson(response, status, body, headers = {}) {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(text),
    ...headers,
  });
  response.end(text);
}

function readBody(request) {
  return new Promise((resolve) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => resolve(body));
  });
}

/* ---------------------------------------------------------------- OAuth state */

const clients = new Map();
const codes = new Map();
const accessTokens = new Map();
const refreshTokens = new Map();
/** Grant types seen at /token, so tests can assert a real token refresh. */
const grantLog = [];
let lastAuthorizeRequest = null;
let nextId = 0;

function randomToken() {
  return randomBytes(24).toString("hex");
}

function pkceChallenge(verifier) {
  return createHash("sha256").update(verifier).digest("base64url");
}

const server = createServer(
  {
    key: readFileSync(arg("key", fileURLToPath(new URL("server.key", TLS)))),
    cert: readFileSync(arg("cert", fileURLToPath(new URL("server.crt", TLS)))),
  },
  (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "*");
    response.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, Mcp-Session-Id");

    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }

    const url = new URL(request.url, base());
    const path = url.pathname;

    // Test hooks: expire every access token (refresh tokens stay valid) so the
    // client has to run a real refresh_token grant, and read the grant log.
    if (request.method === "POST" && path === "/__expire") {
      const expired = accessTokens.size;
      accessTokens.clear();
      sendJson(response, 200, { expired });
      return;
    }
    if (request.method === "GET" && path === "/__stats") {
      sendJson(response, 200, {
        grants: grantLog,
        clients: [...clients.values()].map((client) => ({
          clientId: client.client_id,
          redirectUris: client.redirect_uris,
        })),
        lastAuthorize: lastAuthorizeRequest,
        accessTokens: accessTokens.size,
        refreshTokens: refreshTokens.size,
      });
      return;
    }

    // RFC 9728 protected resource metadata. The SDK probes the path-scoped URL
    // first and the root URL as a fallback.
    if (
      request.method === "GET" &&
      (path === "/.well-known/oauth-protected-resource" ||
        path === "/.well-known/oauth-protected-resource/mcp")
    ) {
      sendJson(response, 200, {
        resource: `${base()}/mcp`,
        authorization_servers: [base()],
        scopes_supported: ["mcp"],
        bearer_methods_supported: ["header"],
      });
      return;
    }

    // RFC 8414 authorization server metadata.
    if (request.method === "GET" && path === "/.well-known/oauth-authorization-server") {
      sendJson(response, 200, {
        issuer: base(),
        authorization_endpoint: `${base()}/authorize`,
        token_endpoint: `${base()}/token`,
        registration_endpoint: `${base()}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        authorization_response_iss_parameter_supported: true,
        scopes_supported: ["mcp"],
      });
      return;
    }

    // Dynamic client registration (RFC 7591).
    if (request.method === "POST" && path === "/register") {
      void readBody(request).then((body) => {
        let metadata = {};
        try {
          metadata = JSON.parse(body || "{}");
        } catch {
          sendJson(response, 400, { error: "invalid_client_metadata" });
          return;
        }
        if (!Array.isArray(metadata.redirect_uris) || metadata.redirect_uris.length === 0) {
          sendJson(response, 400, { error: "invalid_redirect_uri" });
          return;
        }
        const clientId = `client-${++nextId}`;
        const client = { ...metadata, client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000) };
        clients.set(clientId, client);
        sendJson(response, 201, client);
      });
      return;
    }

    // Authorization endpoint. Auto-approves and redirects with a code.
    if (request.method === "GET" && path === "/authorize") {
      const clientId = url.searchParams.get("client_id") ?? "";
      const redirectUri = url.searchParams.get("redirect_uri") ?? "";
      const codeChallenge = url.searchParams.get("code_challenge") ?? "";
      const method = url.searchParams.get("code_challenge_method") ?? "";
      const state = url.searchParams.get("state");
      const client = clients.get(clientId);
      lastAuthorizeRequest = {
        clientId,
        redirectUri,
        registered: client?.redirect_uris ?? null,
        responseType: url.searchParams.get("response_type"),
        method,
        hasChallenge: Boolean(codeChallenge),
      };

      if (!client || !client.redirect_uris?.includes(redirectUri)) {
        sendJson(response, 400, { error: "invalid_request", error_description: "Unknown client or redirect_uri" });
        return;
      }
      if (url.searchParams.get("response_type") !== "code") {
        sendJson(response, 400, { error: "unsupported_response_type" });
        return;
      }
      if (!codeChallenge || method !== "S256") {
        sendJson(response, 400, { error: "invalid_request", error_description: "PKCE S256 is required" });
        return;
      }

      const code = randomToken();
      codes.set(code, { clientId, redirectUri, codeChallenge, expiresAt: Date.now() + 5 * 60 * 1000 });
      const target = new URL(redirectUri);
      target.searchParams.set("code", code);
      if (state) target.searchParams.set("state", state);
      // RFC 9207: the metadata advertises iss parameter support, so every
      // authorization response carries the issuer identifier.
      target.searchParams.set("iss", base());
      response.writeHead(302, { Location: target.toString() }).end();
      return;
    }

    // Token endpoint: authorization_code and refresh_token grants.
    if (request.method === "POST" && path === "/token") {
      void readBody(request).then((body) => {
        const form = new URLSearchParams(body);
        const grantType = form.get("grant_type");
        grantLog.push(grantType);

        if (grantType === "authorization_code") {
          const code = form.get("code") ?? "";
          const clientId = form.get("client_id") ?? "";
          const redirectUri = form.get("redirect_uri") ?? "";
          const verifier = form.get("code_verifier") ?? "";
          const record = codes.get(code);
          codes.delete(code);

          if (
            !record ||
            record.expiresAt < Date.now() ||
            record.clientId !== clientId ||
            record.redirectUri !== redirectUri ||
            pkceChallenge(verifier) !== record.codeChallenge
          ) {
            sendJson(response, 400, { error: "invalid_grant" });
            return;
          }

          const access = randomToken();
          const refresh = randomToken();
          accessTokens.set(access, { clientId });
          refreshTokens.set(refresh, { clientId });
          sendJson(response, 200, {
            access_token: access,
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: refresh,
            scope: "mcp",
          });
          return;
        }

        if (grantType === "refresh_token") {
          const refresh = form.get("refresh_token") ?? "";
          const record = refreshTokens.get(refresh);
          if (!record) {
            sendJson(response, 400, { error: "invalid_grant" });
            return;
          }
          const access = randomToken();
          accessTokens.set(access, { clientId: record.clientId });
          sendJson(response, 200, {
            access_token: access,
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: refresh,
            scope: "mcp",
          });
          return;
        }

        sendJson(response, 400, { error: "unsupported_grant_type" });
      });
      return;
    }

    // The protected MCP endpoint.
    if (request.method === "POST" && path === "/mcp") {
      const header = request.headers.authorization ?? "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!token || !accessTokens.has(token)) {
        sendJson(
          response,
          401,
          { error: "invalid_token" },
          {
            "WWW-Authenticate": `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource/mcp"`,
          },
        );
        return;
      }

      void readBody(request).then((body) => {
        let message;
        try {
          message = body ? JSON.parse(body) : undefined;
        } catch {
          response.writeHead(400).end();
          return;
        }
        if (!message || message.id === undefined) {
          response.writeHead(202).end();
          return;
        }
        sendJson(response, 200, reply(message));
      });
      return;
    }

    response.writeHead(404).end();
  },
);

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`LISTENING ${port}\n`);
});
