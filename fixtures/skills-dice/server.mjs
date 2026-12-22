import { createInterface } from "node:readline";
import { handle } from "../_shared/skills-server.mjs";

const send = (message) => {
  process.stdout.write(JSON.stringify(message) + "\n");
};

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) {
    return;
  }

  const message = JSON.parse(line);
  if (message.id === undefined) {
    return;
  }

  try {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: handle(message.method, message.params),
    });
  } catch (error) {
    send({
      jsonrpc: "2.0",
      id: message.id,
      error: {
        code: -32603,
        message: String(error?.message ?? error),
      },
    });
  }
});
