import type { Client } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import type { Skill, SkillFileContent } from "./types";

export interface ServerSkills {
  skills: Skill[];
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
    return { skills: [] };
  }
  try {
    const { skills } = await client.list();
    return { skills };
  } catch (error) {
    return {
      skills: [],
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
