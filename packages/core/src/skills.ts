import type { Client } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import type { Skill, SkillDirectoryEntry, SkillFileContent } from "./types";

export interface ServerSkills {
  skills: Skill[];
  /** The server declared the Skills extension's `directoryRead` capability. */
  directoryRead: boolean;
  error?: string;
}

/**
 * List the MCP Skills extension (SEP-2640) entries a server advertises.
 * Servers without the extension yield an empty list. A server that advertises
 * the extension but returns an invalid listing is reported through `error` so
 * the connection can still succeed.
 */
export async function listServerSkills(mcp: Client): Promise<ServerSkills> {
  const client = new SkillsClient(mcp);
  if (!client.supported) {
    return { skills: [], directoryRead: false };
  }
  try {
    const { skills } = await client.list();
    return { skills, directoryRead: client.directoryRead };
  } catch (error) {
    return {
      skills: [],
      directoryRead: client.directoryRead,
      error: error instanceof Error ? error.message : "Could not list skills",
    };
  }
}

/** Fetch one skill entry by its SKILL.md URI, listed or not. */
export async function getServerSkill(mcp: Client, uri: string): Promise<Skill> {
  const client = new SkillsClient(mcp);
  if (!client.supported) {
    throw new Error("Server does not support the MCP Skills extension");
  }
  return (await client.get(uri)).skill;
}

/** Read one listed skill file, keeping the SDK's size/digest/frontmatter checks. */
export async function readServerSkillFile(
  mcp: Client,
  skill: Skill,
  ref?: string,
): Promise<SkillFileContent> {
  const file = await new SkillsClient(mcp).read(skill, ref);
  return {
    uri: file.uri,
    ...(file.mimeType !== undefined ? { mimeType: file.mimeType } : {}),
    ...(file.text !== undefined ? { text: file.text } : {}),
    size: file.bytes.byteLength,
    verified: file.verified,
    ...(file.frontmatter !== undefined ? { frontmatter: file.frontmatter } : {}),
    ...(file.body !== undefined ? { body: file.body } : {}),
  };
}

/**
 * List the direct children of a skill directory (for example
 * `skill://dice-guide/` or `skill://dice-guide/references/`). Gated by the
 * server's `directoryRead` capability.
 */
export async function readServerSkillDirectory(
  mcp: Client,
  uri: string,
): Promise<SkillDirectoryEntry[]> {
  const client = new SkillsClient(mcp);
  if (!client.supported) {
    throw new Error("Server does not support the MCP Skills extension");
  }
  if (!client.directoryRead) {
    throw new Error("Server does not advertise directoryRead for MCP Skills");
  }
  const { resources } = await client.readDirectory(uri);
  return resources;
}
