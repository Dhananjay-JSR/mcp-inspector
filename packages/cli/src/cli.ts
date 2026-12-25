import { createInterface } from "node:readline/promises";
import { Client } from "@modelcontextprotocol/client";
import type { CallToolResult } from "@modelcontextprotocol/client";
import {
  DEFAULT_CLIENT_INFO,
  getServerSkill,
  listServerSkills,
  readServerSkillDirectory,
  readServerSkillFile,
  runAppsCheck,
  runAppsCheckPair,
  uiClientCapabilities,
} from "@dhananjay-jsr/mcp-inspector-core";
import type { AppsCheckResult, TimelineEvent } from "@dhananjay-jsr/mcp-inspector-core";
import {
  flagBool,
  flagStrings,
  parseArgs,
  UsageError,
} from "./args";
import type { FlagValue } from "./args";
import { bodyText, checkText, skillDirectoryText, skillsText, skillText, toolsText } from "./format";
import { ExecutionHistory, executionStatus, serverKey } from "./history";
import { render } from "./render";
import { resolve } from "node:path";
import {
  createTransport,
  hasInitialize,
  parseServerSpec,
  transportKinds,
} from "./server";
import type { RemoteKind, ServerSpec } from "./server";

export interface CliIO {
  stdout(line: string): void;
  stderr(line: string): void;
}

const defaultIO: CliIO = {
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

class ConnectError extends Error {}

async function confirm(question: string): Promise<boolean> {
  const readline = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await readline.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    readline.close();
  }
}

const HELP = {
  schema: "mcp-inspector/help@1",
  name: "mcp-inspector",
  version: "1.0.0",
  description: "Check MCP Apps before a host tries to render them.",
  output:
    "JSON when stdout is not a TTY, pretty when it is. --json and --pretty override.",
  exitCodes: {
    "0": "no error findings",
    "1": "findings with severity error",
    "2": "could not connect",
    "3": "usage error",
  },
  commands: [
    {
      name: "apps check",
      usage:
        'mcp-inspector apps check <server> [--call-tools] [--discover] [--no-ui-capability] [--ndjson]',
      description:
        "Run APP001-APP015 against one server. Compares both UI-capability handshakes by default.",
    },
    {
      name: "apps render",
      usage:
        "mcp-inspector apps render <server> [--uri <ui://…> | --tool <name>] [--out <dir>] [--execution <id> | --latest | --random | --run --args <json> [--yes]]",
      description:
        "Render a View in a headless browser without calling a tool, using an execution context only when asked.",
    },
    {
      name: "tools list",
      usage: "mcp-inspector tools list <server>",
      description: "List the tools a server exposes.",
    },
    {
      name: "tools call",
      usage: "mcp-inspector tools call <server> --tool <name> [--args <json>]",
      description: "Call one tool, print its result, and save the execution.",
    },
    {
      name: "executions list",
      usage: "mcp-inspector executions list <server>",
      description: "List the saved executions for a server.",
    },
    {
      name: "resources read",
      usage: "mcp-inspector resources read <server> --uri <ui://…>",
      description: "Read one resource, usually a View document.",
    },
    {
      name: "skills list",
      usage: "mcp-inspector skills list <server>",
      description: "List the MCP Skills extension entries a server exposes.",
    },
    {
      name: "skills get",
      usage: "mcp-inspector skills get <server> --uri <skill://…/SKILL.md>",
      description: "Get one MCP Skills entry by its SKILL.md URI, listed or not.",
    },
    {
      name: "skills read",
      usage:
        "mcp-inspector skills read <server> --uri <skill://…/SKILL.md> [--ref <path>]",
      description:
        "Read and verify one file of a listed skill. Defaults to SKILL.md.",
    },
    {
      name: "skills directory",
      usage: "mcp-inspector skills directory <server> --uri <skill://…/>",
      description: "List the direct children of a skill directory.",
    },
    {
      name: "schema",
      usage: "mcp-inspector schema [command]",
      description: "Print the JSON schema of a command's output.",
    },
  ],
  server:
    'A server is stdio:"<command>" or an http(s) URL. Headers use --header "Name: value" or MCP_INSPECTOR_HEADER_<NAME>.',
};

const FINDING_SCHEMA = {
  type: "object",
  required: ["id", "severity", "title", "detail", "evidence", "fix"],
  properties: {
    id: { type: "string" },
    severity: { enum: ["error", "warning", "info"] },
    title: { type: "string" },
    detail: { type: "string" },
    evidence: { type: "array", items: { type: "object" } },
    fix: { type: "string" },
    spec: { type: "string" },
    tool: { type: "string" },
    resourceUri: { type: "string" },
  },
};

const SCHEMAS: Record<string, unknown> = {
  "apps check": {
    schema: "mcp-inspector/apps-check@1",
    type: "object",
    required: ["schema", "verdict", "findings"],
    properties: {
      schema: { const: "mcp-inspector/apps-check@1" },
      server: {
        type: "object",
        properties: {
          name: { type: "string" },
          version: { type: "string" },
          protocolVersion: { type: "string" },
        },
      },
      verdict: {
        type: "object",
        required: ["ok", "summary"],
        properties: {
          ok: { type: "boolean" },
          stoppedAt: { type: "string" },
          summary: { type: "string" },
        },
      },
      findings: { type: "array", items: FINDING_SCHEMA },
    },
  },
  "apps render": {
    schema: "mcp-inspector/apps-render@1",
    type: "object",
    required: ["schema", "verdict", "findings", "files"],
    properties: {
      schema: { const: "mcp-inspector/apps-render@1" },
      server: { type: "object" },
      verdict: { type: "object" },
      findings: { type: "array", items: FINDING_SCHEMA },
      height: { type: "number" },
      execution: {
        type: ["object", "null"],
        properties: {
          id: { type: "string" },
          toolName: { type: "string" },
          status: { enum: ["success", "error"] },
          timestamp: { type: "number" },
        },
      },
      files: {
        type: "object",
        required: ["screenshot", "timeline", "findings"],
        properties: {
          screenshot: { type: "string" },
          timeline: { type: "string" },
          findings: { type: "string" },
        },
      },
    },
  },
  "tools list": {
    schema: "mcp-inspector/tools-list@1",
    type: "object",
    required: ["schema", "tools"],
    properties: {
      schema: { const: "mcp-inspector/tools-list@1" },
      server: { type: "object" },
      tools: { type: "array", items: { type: "object" } },
    },
  },
  "tools call": {
    schema: "mcp-inspector/tools-call@1",
    type: "object",
    required: ["schema", "tool", "result", "executionId"],
    properties: {
      schema: { const: "mcp-inspector/tools-call@1" },
      tool: { type: "string" },
      result: { type: "object" },
      executionId: { type: "string" },
      execution: { type: "object" },
    },
  },
  "executions list": {
    schema: "mcp-inspector/executions@1",
    type: "object",
    required: ["schema", "server", "executions"],
    properties: {
      schema: { const: "mcp-inspector/executions@1" },
      server: { type: "string" },
      executions: { type: "array", items: { type: "object" } },
    },
  },
  "resources read": {
    schema: "mcp-inspector/resources-read@1",
    type: "object",
    required: ["schema", "uri", "contents"],
    properties: {
      schema: { const: "mcp-inspector/resources-read@1" },
      uri: { type: "string" },
      contents: { type: "array", items: { type: "object" } },
    },
  },
  "skills list": {
    schema: "mcp-inspector/skills-list@1",
    type: "object",
    required: ["schema", "skills"],
    properties: {
      schema: { const: "mcp-inspector/skills-list@1" },
      server: { type: "object" },
      skills: { type: "array", items: { type: "object" } },
    },
  },
  "skills get": {
    schema: "mcp-inspector/skills-get@1",
    type: "object",
    required: ["schema", "uri", "skill"],
    properties: {
      schema: { const: "mcp-inspector/skills-get@1" },
      server: { type: "object" },
      uri: { type: "string" },
      skill: { type: "object" },
    },
  },
  "skills read": {
    schema: "mcp-inspector/skills-read@1",
    type: "object",
    required: ["schema", "uri", "file"],
    properties: {
      schema: { const: "mcp-inspector/skills-read@1" },
      server: { type: "object" },
      uri: { type: "string" },
      ref: { type: ["string", "null"] },
      file: { type: "object" },
    },
  },
  "skills directory": {
    schema: "mcp-inspector/skills-directory@1",
    type: "object",
    required: ["schema", "uri", "resources"],
    properties: {
      schema: { const: "mcp-inspector/skills-directory@1" },
      server: { type: "object" },
      uri: { type: "string" },
      resources: { type: "array", items: { type: "object" } },
    },
  },
};

export async function main(argv: string[], io: CliIO = defaultIO): Promise<number> {
  try {
    return await dispatch(argv, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(error.message);
      io.stderr("");
      io.stderr(helpText());
      return 3;
    }
    if (error instanceof ConnectError) {
      io.stderr(error.message);
      return 2;
    }
    io.stderr(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

async function dispatch(argv: string[], io: CliIO): Promise<number> {
  const { positionals, flags } = parseArgs(argv);

  if (flagBool(flags, "help") || positionals.length === 0) {
    printHelp(flags, io);
    return 0;
  }

  const [group, action, server] = positionals;

  if (group === "schema") {
    return schema(positionals.slice(1).join(" "), flags, io);
  }

  switch (`${group} ${action}`) {
    case "apps check":
      return appsCheck(server, flags, io);
    case "apps render":
      return appsRender(server, flags, io);
    case "tools list":
      return toolsList(server, flags, io);
    case "tools call":
      return toolsCall(server, flags, io);
    case "executions list":
      return executionsList(server, flags, io);
    case "resources read":
      return resourcesRead(server, flags, io);
    case "skills list":
      return skillsList(server, flags, io);
    case "skills get":
      return skillsGet(server, flags, io);
    case "skills read":
      return skillsRead(server, flags, io);
    case "skills directory":
      return skillsDirectory(server, flags, io);
    default:
      throw new UsageError(`Unknown command: ${positionals.join(" ")}`);
  }
}

async function appsCheck(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const onEvent = eventPrinter(flags, io);
  const options = {
    callTools: flagBool(flags, "call-tools"),
    versionNegotiation: (flagBool(flags, "discover") ? "auto" : "legacy") as
      | "auto"
      | "legacy",
    onEvent,
  };

  const single = flagBool(flags, "no-ui-capability");
  let result: AppsCheckResult | undefined;

  for (const kind of transportKinds(spec)) {
    result = single
      ? await runAppsCheck(createTransport(spec, kind), {
          ...options,
          uiCapability: false,
        })
      : await runAppsCheckPair(() => createTransport(spec, kind), options);
    if (!result.connectError) {
      break;
    }
  }

  if (!result) {
    throw new ConnectError(`Could not connect to ${server ?? "the server"}.`);
  }

  const code = result.connectError
    ? 2
    : result.findings.some((finding) => finding.severity === "error")
      ? 1
      : 0;

  print(
    io,
    flags,
    {
      schema: "mcp-inspector/apps-check@1",
      server: result.server ?? {},
      verdict: result.verdict,
      findings: result.findings,
    },
    checkText(result, "MCP Inspector: apps render"),
  );

  return code;
}

async function appsRender(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const outDir = resolve(flagStringFlag(flags, "out") ?? "mcp-inspector-render");
  const tool = flagStringFlag(flags, "tool");
  const uri = flagStringFlag(flags, "uri");
  const executionId = flagStringFlag(flags, "execution");
  const latest = flagBool(flags, "latest");
  const random = flagBool(flags, "random");
  const run = flagBool(flags, "run");
  const yes = flagBool(flags, "yes");

  if ([Boolean(executionId), latest, random, run].filter(Boolean).length > 1) {
    throw new UsageError(
      "Use only one of --run, --execution, --latest, or --random.",
    );
  }
  if (flagStringFlag(flags, "args") !== undefined && !run) {
    throw new UsageError("--args requires --run.");
  }
  if (yes && !run) {
    throw new UsageError("--yes requires --run.");
  }

  const history = new ExecutionHistory();
  const serverName = serverKey(spec);

  const resolveExecution = async (context: {
    client: Client;
    tools: Array<{ name: string; _meta?: unknown }>;
    tool: { name: string; _meta?: unknown };
    uri: string;
  }) => {
    const appToolNames = new Set(
      context.tools
        .filter((candidate) => toolUiUri(candidate) === context.uri)
        .map((candidate) => candidate.name),
    );

    if (run) {
      const appTools = context.tools.filter(
        (candidate) => toolUiUri(candidate) === context.uri,
      );
      if (appTools.length > 1 && !flagStringFlag(flags, "tool")) {
        throw new UsageError(
          `Multiple tools are linked to ${context.uri}. Pass --tool <name> to choose one.`,
        );
      }

      if (!yes) {
        if (!process.stdin.isTTY) {
          throw new UsageError(
            "Refusing to execute a tool in a non-interactive terminal. Pass --yes, or use `tools call` explicitly.",
          );
        }
        const approved = await confirm(
          `Run ${context.tool.name}? This may mutate server state.`,
        );
        if (!approved) {
          throw new UsageError("Cancelled.");
        }
      }

      const args = parseJsonObject(flagStringFlag(flags, "args") ?? "{}");
      const startedAt = Date.now();
      const result = (await context.client.callTool({
        name: context.tool.name,
        arguments: args,
      })) as CallToolResult;

      return history.add({
        server: serverName,
        toolName: context.tool.name,
        arguments: args,
        result,
        status: executionStatus(result),
        duration: Date.now() - startedAt,
        source: "run-and-render",
      });
    }

    if (executionId) {
      const execution = history.get(executionId, serverName);
      if (!execution) {
        throw new UsageError(
          `Execution ${executionId} was not found for this server.`,
        );
      }
      if (!appToolNames.has(execution.toolName)) {
        throw new UsageError(
          `Execution ${executionId} is for ${execution.toolName}, which is not linked to ${context.uri}.`,
        );
      }
      return execution;
    }

    if (latest || random) {
      const execution = random
        ? history.random(serverName, appToolNames)
        : history.latest(serverName, appToolNames);
      if (!execution) {
        throw new UsageError(
          `No ${random ? "recent" : "latest"} execution for this App. Run the tool with --run, or use tools call first.`,
        );
      }
      return execution;
    }

    return undefined;
  };

  const result = await render({ spec, tool, uri, outDir, resolveExecution });
  const execution = result.execution;
  const code = result.findings.some((finding) => finding.severity === "error")
    ? 1
    : 0;
  const executionSummary = execution
    ? {
        id: execution.id,
        toolName: execution.toolName,
        status: execution.status,
        timestamp: execution.timestamp,
      }
    : null;

  const text = [
    checkText(result, "MCP Inspector: apps render"),
    "",
    `execution: ${
      execution
        ? `${execution.toolName} · ${execution.id}`
        : "none (initialize only)"
    }`,
    `height: ${result.height}px`,
    "files:",
    `  screenshot: ${result.files.screenshot}`,
    `  timeline:   ${result.files.timeline}`,
    `  findings:   ${result.files.findings}`,
  ].join("\n");

  print(
    io,
    flags,
    {
      schema: "mcp-inspector/apps-render@1",
      server: result.server ?? {},
      verdict: result.verdict,
      findings: result.findings,
      height: result.height,
      execution: executionSummary,
      files: result.files,
    },
    text,
  );

  return code;
}

async function toolsList(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const { client, close } = await connectClient(spec);

  try {
    const { tools } = await client.listTools();
    print(
      io,
      flags,
      {
        schema: "mcp-inspector/tools-list@1",
        server: clientServer(client),
        tools,
      },
      toolsText(tools),
    );
    return 0;
  } finally {
    await close();
  }
}

async function toolsCall(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const tool = flagStringFlag(flags, "tool");
  if (!tool) {
    throw new UsageError("Missing --tool <name>.");
  }

  const args = parseJsonObject(flagStringFlag(flags, "args") ?? "{}");
  const history = new ExecutionHistory();
  const { client, close } = await connectClient(spec);

  try {
    const startedAt = Date.now();
    const result = (await client.callTool({
      name: tool,
      arguments: args,
    })) as CallToolResult;
    const execution = history.add({
      server: serverKey(spec),
      toolName: tool,
      arguments: args,
      result,
      status: executionStatus(result),
      duration: Date.now() - startedAt,
      source: "manual",
    });
    const failed = execution.status === "error";

    print(
      io,
      flags,
      {
        schema: "mcp-inspector/tools-call@1",
        tool,
        result,
        executionId: execution.id,
        execution: {
          id: execution.id,
          status: execution.status,
          timestamp: execution.timestamp,
          duration: execution.duration,
        },
      },
      `${bodyText(result)}\nexecution: ${execution.id}`,
    );
    return failed ? 1 : 0;
  } finally {
    await close();
  }
}

async function executionsList(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const history = new ExecutionHistory();
  const serverName = serverKey(spec);
  const executions = history.list(serverName);

  const text = executions.length
    ? executions
        .map(
          (execution) =>
            `${execution.id}  ${execution.toolName}  ${execution.status}` +
            `${execution.duration !== undefined ? `  ${execution.duration}ms` : ""}` +
            `  ${new Date(execution.timestamp).toISOString()}`,
        )
        .join("\n")
    : "No executions for this server.";

  print(
    io,
    flags,
    {
      schema: "mcp-inspector/executions@1",
      server: serverName,
      executions,
    },
    text,
  );
  return 0;
}

async function resourcesRead(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const uri = flagStringFlag(flags, "uri");
  if (!uri) {
    throw new UsageError("Missing --uri <ui://…>.");
  }

  const { client, close } = await connectClient(spec);

  try {
    const result = await client.readResource({ uri });
    print(
      io,
      flags,
      {
        schema: "mcp-inspector/resources-read@1",
        uri,
        contents: result.contents,
      },
      bodyText(result.contents),
    );
    return 0;
  } finally {
    await close();
  }
}

async function skillsList(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const { client, close } = await connectClient(spec);

  try {
    const { skills, error } = await listServerSkills(client);
    if (error) {
      throw new Error(error);
    }
    print(
      io,
      flags,
      {
        schema: "mcp-inspector/skills-list@1",
        server: clientServer(client),
        skills,
      },
      skillsText(skills),
    );
    return 0;
  } finally {
    await close();
  }
}

async function skillsGet(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const uri = flagStringFlag(flags, "uri");
  if (!uri) {
    throw new UsageError("Missing --uri <skill://…/SKILL.md>.");
  }
  const { client, close } = await connectClient(spec);

  try {
    const skill = await getServerSkill(client, uri);
    print(
      io,
      flags,
      {
        schema: "mcp-inspector/skills-get@1",
        server: clientServer(client),
        uri: skill.uri,
        skill,
      },
      skillText(skill),
    );
    return 0;
  } finally {
    await close();
  }
}

async function skillsDirectory(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const uri = flagStringFlag(flags, "uri");
  if (!uri) {
    throw new UsageError("Missing --uri <skill://…/>.");
  }
  const { client, close } = await connectClient(spec);

  try {
    const resources = await readServerSkillDirectory(client, uri);
    print(
      io,
      flags,
      {
        schema: "mcp-inspector/skills-directory@1",
        server: clientServer(client),
        uri,
        resources,
      },
      skillDirectoryText(uri, resources),
    );
    return 0;
  } finally {
    await close();
  }
}

async function skillsRead(
  server: string | undefined,
  flags: Record<string, FlagValue>,
  io: CliIO,
): Promise<number> {
  const spec = parseServerSpec(server, flagStrings(flags, "header"));
  const uri = flagStringFlag(flags, "uri");
  if (!uri) {
    throw new UsageError("Missing --uri <skill://…/SKILL.md>.");
  }
  const ref = flagStringFlag(flags, "ref");
  const { client, close } = await connectClient(spec);

  try {
    const skill = await getServerSkill(client, uri);
    const file = await readServerSkillFile(client, skill, ref);
    print(
      io,
      flags,
      {
        schema: "mcp-inspector/skills-read@1",
        server: clientServer(client),
        uri: skill.uri,
        ref: ref ?? null,
        file,
      },
      file.text ?? bodyText(file),
    );
    return 0;
  } finally {
    await close();
  }
}

function schema(
  name: string,
  flags: Record<string, FlagValue>,
  io: CliIO,
): number {
  if (!name) {
    print(io, flags, SCHEMAS, bodyText(SCHEMAS));
    return 0;
  }

  const value = SCHEMAS[name];
  if (!value) {
    throw new UsageError(
      `Unknown command "${name}". Try ${Object.keys(SCHEMAS).map((key) => `"${key}"`).join(", ")}.`,
    );
  }

  print(io, flags, value, bodyText(value));
  return 0;
}

async function connectClient(
  spec: ServerSpec,
): Promise<{ client: Client; close: () => Promise<void> }> {
  let lastError: unknown;

  for (const kind of transportKinds(spec)) {
    const client = new Client(DEFAULT_CLIENT_INFO, {
      capabilities: uiClientCapabilities(),
    });

    try {
      await client.connect(createTransport(spec, kind as RemoteKind | undefined));
      return {
        client,
        close: async () => {
          try {
            await client.close();
          } catch {
            // The process may already be gone.
          }
        },
      };
    } catch (error) {
      lastError = error;
      try {
        await client.close();
      } catch {
        // Ignore cleanup failures.
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new ConnectError(`Could not connect to ${describe(spec)}: ${message}`);
}

function describe(spec: ServerSpec): string {
  return spec.kind === "stdio" ? `${spec.command} ${spec.args.join(" ")}`.trim() : spec.url;
}

function clientServer(client: Client): {
  name?: string;
  version?: string;
  protocolVersion?: string;
} {
  const version = client.getServerVersion();
  return {
    name: version?.name,
    version: version?.version,
    protocolVersion: client.getNegotiatedProtocolVersion(),
  };
}

function eventPrinter(
  flags: Record<string, FlagValue>,
  io: CliIO,
): ((event: TimelineEvent) => void) | undefined {
  if (!flagBool(flags, "ndjson")) {
    return undefined;
  }
  return (event) => io.stdout(JSON.stringify(event));
}

function print(
  io: CliIO,
  flags: Record<string, FlagValue>,
  value: unknown,
  text: string,
): void {
  const json =
    flagBool(flags, "json") ||
    (!flagBool(flags, "pretty") && !process.stdout.isTTY);
  io.stdout(json ? JSON.stringify(value, null, 2) : text);
}

function printHelp(flags: Record<string, FlagValue>, io: CliIO): void {
  if (flagBool(flags, "json") || (!flagBool(flags, "pretty") && !process.stdout.isTTY)) {
    io.stdout(JSON.stringify(HELP, null, 2));
    return;
  }
  io.stdout(helpText());
}

function helpText(): string {
  const lines = [
    "mcp-inspector — check MCP Apps before a host tries to render them",
    "",
    "Usage:",
  ];
  for (const command of HELP.commands) {
    lines.push(`  ${command.usage}`, `      ${command.description}`, "");
  }
  lines.push(`Servers: ${HELP.server}`, "", `Output: ${HELP.output}`);
  lines.push(
    `Exit codes: ${Object.entries(HELP.exitCodes)
      .map(([code, text]) => `${code} ${text}`)
      .join("; ")}.`,
  );
  return lines.join("\n");
}

function toolUiUri(tool: { _meta?: unknown }): string | undefined {
  const meta = tool._meta as
    | { ui?: { resourceUri?: string }; "ui/resourceUri"?: string }
    | undefined;
  return meta?.ui?.resourceUri ?? meta?.["ui/resourceUri"];
}

function flagStringFlag(
  flags: Record<string, FlagValue>,
  name: string,
): string | undefined {
  const value = flags[name];
  if (typeof value !== "string") {
    return undefined;
  }
  return value;
}

function parseJsonObject(raw: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new UsageError(
      `--args is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new UsageError("--args must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

export { hasInitialize };
