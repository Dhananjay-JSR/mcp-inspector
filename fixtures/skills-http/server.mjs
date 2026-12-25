import { createServer } from "node:http";
import { handle } from "../_shared/skills-server.mjs";

const portArg = process.argv.indexOf("--port");
const port = Number(
  portArg >= 0 ? process.argv[portArg + 1] : process.env.PORT || 3982,
);

function reply(message) {
  try {
    return { jsonrpc: "2.0", id: message.id, result: handle(message.method, message.params) };
  } catch (error) {
    return {
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32603, message: String(error?.message ?? error) },
    };
  }
}

const server = createServer((request, response) => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "*");
  response.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");

  if (request.method === "OPTIONS") {
    response.writeHead(204).end();
    return;
  }

  if (!request.url?.startsWith("/mcp")) {
    response.writeHead(404).end();
    return;
  }

  if (request.method !== "POST") {
    // Stateless Streamable HTTP has no standalone SSE stream to resume.
    response.writeHead(405).end();
    return;
  }

  let body = "";
  request.on("data", (chunk) => {
    body += chunk;
  });
  request.on("end", () => {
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

    const text = JSON.stringify(reply(message));
    response.writeHead(200, {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(text),
    });
    response.end(text);
  });
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`LISTENING ${port}\n`);
});
