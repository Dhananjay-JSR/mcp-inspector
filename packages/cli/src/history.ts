import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/client";
import type { ToolExecution } from "@dhananjay-jsr/mcp-inspector-core";
import type { ServerSpec } from "./server";

export interface StoredExecution extends ToolExecution {
  /** Stable server identity, so history cannot leak across servers. */
  server: string;
}

interface HistoryFile {
  version: 1;
  executions: StoredExecution[];
}

/** A stable, secret-free key for a server spec. */
export function serverKey(spec: ServerSpec): string {
  return spec.kind === "stdio"
    ? `stdio:${spec.command}${spec.args.length ? " " + spec.args.join(" ") : ""}`
    : `http:${spec.url}`;
}

export function executionStatus(result: CallToolResult): "success" | "error" {
  return (result as { isError?: boolean }).isError === true ? "error" : "success";
}

/**
 * The CLI's execution history. It is stored outside the repo by default and
 * can be redirected with MCP_INSPECTOR_HISTORY for tests or CI.
 */
export class ExecutionHistory {
  private counter = 0;

  constructor(
    private readonly file = process.env.MCP_INSPECTOR_HISTORY ??
      join(homedir(), ".mcp-inspector", "executions.json"),
    private readonly limit = 100,
  ) {}

  list(server?: string): StoredExecution[] {
    const entries = this.read()
      .filter((entry) => !server || entry.server === server)
      .sort((left, right) => right.timestamp - left.timestamp);
    return entries;
  }

  get(id: string, server?: string): StoredExecution | undefined {
    return this.read().find(
      (entry) => entry.id === id && (!server || entry.server === server),
    );
  }

  latest(server: string, toolNames: Set<string>): StoredExecution | undefined {
    return this.list(server).find((entry) => toolNames.has(entry.toolName));
  }

  random(
    server: string,
    toolNames: Set<string>,
    random: () => number = Math.random,
  ): StoredExecution | undefined {
    const matches = this.list(server).filter((entry) =>
      toolNames.has(entry.toolName),
    );
    if (matches.length === 0) {
      return undefined;
    }
    return matches[Math.floor(random() * matches.length)];
  }

  add(input: Omit<StoredExecution, "id" | "timestamp">): StoredExecution {
    const executions = this.read();
    const entry: StoredExecution = {
      ...input,
      id: `${Date.now().toString(36)}-${process.pid.toString(36)}-${++this.counter}`,
      timestamp: Date.now(),
    };

    executions.push(entry);
    this.write(executions.slice(-this.limit));
    return entry;
  }

  private read(): StoredExecution[] {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as
        | HistoryFile
        | StoredExecution[];
      const executions = Array.isArray(raw) ? raw : raw.executions;
      return Array.isArray(executions) ? executions : [];
    } catch {
      return [];
    }
  }

  private write(executions: StoredExecution[]): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const document: HistoryFile = { version: 1, executions };
    writeFileSync(this.file, JSON.stringify(document, null, 2) + "\n");
  }
}
