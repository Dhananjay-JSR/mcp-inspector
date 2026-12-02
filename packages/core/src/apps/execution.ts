import type { CallToolResult } from "@modelcontextprotocol/client";

export type ExecutionSource = "manual" | "view" | "run-and-render";

/**
 * One tool invocation, kept independently of any rendered App. An App can be
 * rendered later with one of these as its initial context, or with none.
 */
export interface ToolExecution {
  id: string;
  toolName: string;
  arguments: Record<string, unknown>;
  result?: CallToolResult;
  status: "success" | "error";
  timestamp: number;
  duration?: number;
  error?: string;
  source?: ExecutionSource;
}

export interface NewToolExecution {
  toolName: string;
  arguments: Record<string, unknown>;
  result?: CallToolResult;
  status: "success" | "error";
  duration?: number;
  error?: string;
  source?: ExecutionSource;
}

/** Newest-first execution history with a bounded size. */
export class ExecutionStore {
  private readonly items: ToolExecution[] = [];
  private counter = 0;

  constructor(private readonly limit = 100) {}

  add(input: NewToolExecution): ToolExecution {
    const execution: ToolExecution = {
      ...input,
      id: `${Date.now().toString(36)}-${++this.counter}`,
      timestamp: Date.now(),
    };

    this.items.push(execution);
    if (this.items.length > this.limit) {
      this.items.shift();
    }
    return execution;
  }

  list(): ToolExecution[] {
    return [...this.items].reverse();
  }

  get(id: string): ToolExecution | undefined {
    return this.items.find((item) => item.id === id);
  }

  clear(): void {
    this.items.length = 0;
  }

  get size(): number {
    return this.items.length;
  }
}
