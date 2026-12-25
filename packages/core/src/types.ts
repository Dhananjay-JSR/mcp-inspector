import type { DirectoryResource, Skill as McpSkill } from "@modelcontextprotocol/client/ext/skills";
import type { FailureKind } from "./errorHints";

/** A skill entry as listed by the MCP Skills extension (SEP-2640). */
export type Skill = McpSkill;

/** One direct child of a skill directory returned by `resources/directory/read`. */
export type SkillDirectoryEntry = DirectoryResource;

export interface SkillDirectoryResult {
  success: boolean;
  /** The directory URI that was listed. */
  uri?: string;
  resources?: SkillDirectoryEntry[];
  error?: string;
  details?: string;
  kind?: FailureKind;
}

export interface SkillFileContent {
  uri: string;
  mimeType?: string;
  /** Present for text files; binary files only report their size. */
  text?: string;
  size: number;
  verified: boolean;
  frontmatter?: Record<string, unknown>;
  body?: string;
}

export interface SkillReadResult {
  success: boolean;
  file?: SkillFileContent;
  error?: string;
  details?: string;
  kind?: FailureKind;
}

export interface InputSchema {
  type: "object";
  properties?: unknown | null;
  [key: string]: unknown;
}

export interface Tool {
  name: string;
  description?: string;
  input_schema: InputSchema;
  /** MCP Apps lives here: `_meta.ui.resourceUri` declares the View. */
  _meta?: unknown;
  annotations?: unknown;
  outputSchema?: unknown;
}

export type RemoteTransport = "sse" | "streamable-http";

export interface ConnectionResult {
  success: boolean;
  tools?: Tool[];
  /** Skills listed by servers that support the MCP Skills extension. */
  skills?: Skill[];
  /** Set when a server advertises skills but its listing could not be read. */
  skillsError?: string;
  /** The server advertises MCP Skills directory reading. */
  skillsDirectoryRead?: boolean;
  error?: string;
  /** Raw transport error, shown behind a "Technical details" toggle. */
  details?: string;
  /** Set when a remote connection succeeded, so the UI can name the transport. */
  transport?: RemoteTransport;
  /** The server answered 401 and needs an OAuth sign-in. */
  authRequired?: boolean;
  corsLikely?: boolean;
  /** Classified failure, used to choose the error card actions. */
  kind?: FailureKind;
  /** Header-free reproduction command for a remote endpoint. */
  curl?: string;
}

export interface ToolResult {
  success: boolean;
  result?: unknown;
  error?: string;
  details?: string;
  kind?: FailureKind;
}

export type HeadersMap = Record<string, string>;

export interface IMCPClient {
  connectToStdio(scriptPath: string, args?: string): Promise<ConnectionResult>;
  connectToSSE(serverUrl: string, headers?: HeadersMap): Promise<ConnectionResult>;
  connectToStreamableHTTP(serverUrl: string, headers?: HeadersMap): Promise<ConnectionResult>;
  connectToRemote(
    serverUrl: string,
    headers?: HeadersMap,
    relayBase?: string,
    onPhase?: (message: string) => void,
    authMode?: "oauth" | "static",
  ): Promise<ConnectionResult>;
  executeTool(toolName: string, toolArgs: Record<string, unknown>): Promise<ToolResult>;
  /** Re-list skills on the live connection. */
  refreshSkills(): Promise<Skill[]>;
  /** Read and verify one file of a listed skill. */
  readSkill(uri: string, ref?: string): Promise<SkillReadResult>;
  /** List the direct children of a skill directory. */
  readSkillDirectory(uri: string): Promise<SkillDirectoryResult>;
  disconnect(): Promise<void>;
}
