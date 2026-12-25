import { createHash } from "node:crypto";

const NAME = "dice-guide";
const DESCRIPTION = "How to use the dice tool and its reference files.";

const SKILL_FILES = {
  "SKILL.md": `---
name: ${NAME}
description: ${DESCRIPTION}
---

# Dice Guide

Roll the dice with \`roll_dice\`. Read \`references/guide.md\` for the optional sides argument.
`,
  "references/guide.md": `# Dice guide reference

Pass \`sides\` to roll a die with a different number of faces.
`,
};

const base = `skill://${NAME}`;
const fileEntries = Object.entries(SKILL_FILES).map(([path, text]) => {
  const bytes = Buffer.from(text, "utf8");
  return {
    path,
    text,
    uri: `${base}/${path}`,
    digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    size: bytes.byteLength,
  };
});
const filesByUri = new Map(fileEntries.map((file) => [file.uri, file]));
const skill = {
  uri: `${base}/SKILL.md`,
  frontmatter: { name: NAME, description: DESCRIPTION },
  resources: fileEntries
    .map(({ uri, digest, size }) => ({ uri, digest, size }))
    .sort((left, right) => (left.uri < right.uri ? -1 : left.uri > right.uri ? 1 : 0)),
};

export const SKILL_URI = skill.uri;
export const SKILL_DIRECTORY_URI = `${base}/`;
export const SKILL_REFERENCE_URI = `${base}/references/guide.md`;
export const SKILL_REFERENCE_DIRECTORY_URI = `${base}/references/`;

const reference = filesByUri.get(SKILL_REFERENCE_URI);
const manifest = filesByUri.get(SKILL_URI);
const directories = new Map([
  [
    SKILL_DIRECTORY_URI,
    [
      {
        uri: manifest.uri,
        name: "SKILL.md",
        mimeType: "text/markdown",
        size: manifest.size,
      },
      {
        uri: SKILL_REFERENCE_DIRECTORY_URI,
        name: "references",
        mimeType: "inode/directory",
      },
    ],
  ],
  [
    SKILL_REFERENCE_DIRECTORY_URI,
    [
      {
        uri: reference.uri,
        name: "guide.md",
        mimeType: "text/markdown",
        size: reference.size,
      },
    ],
  ],
]);

const TOOL = {
  name: "roll_dice",
  description: "Roll a dice.",
  inputSchema: {
    type: "object",
    properties: { sides: { type: "number", default: 6 } },
  },
};

export function handle(method, params = {}) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: params.protocolVersion ?? "2025-11-25",
        capabilities: {
          tools: {},
          resources: {},
          extensions: {
            "io.modelcontextprotocol/skills": { directoryRead: true },
          },
        },
        serverInfo: { name: "skills-dice", version: "1.0.0" },
      };
    case "tools/list":
      return { tools: [TOOL] };
    case "tools/call": {
      if (params.name !== TOOL.name) {
        throw new Error(`Unknown tool: ${params.name}`);
      }
      const sides = params.arguments?.sides ?? 6;
      const value = 1 + Math.floor(Math.random() * sides);
      return {
        content: [{ type: "text", text: `Rolled a ${value} (d${sides})` }],
        structuredContent: { value, sides },
      };
    }
    case "resources/list":
      return { resources: [] };
    case "resources/read": {
      const file = filesByUri.get(params.uri);
      if (!file) {
        throw new Error(`Unknown resource: ${params.uri}`);
      }
      return {
        contents: [{ uri: file.uri, mimeType: "text/markdown", text: file.text }],
      };
    }
    case "resources/directory/read": {
      const members = directories.get(params.uri);
      if (!members) {
        throw new Error(`Unknown directory: ${params.uri}`);
      }
      return { resources: members };
    }
    case "skills/list":
      return { skills: [skill] };
    case "skills/get": {
      if (params.uri !== skill.uri) {
        throw new Error(`No skill is served at ${params.uri}`);
      }
      return { skill };
    }
    case "ping":
      return {};
    default:
      throw new Error(`Method not found: ${method}`);
  }
}
