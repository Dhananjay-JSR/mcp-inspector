import type {
  Finding,
  ServerIdentity,
  Verdict,
} from "@dhananjay-jsr/mcp-inspector-core";

export interface CheckSummary {
  server?: ServerIdentity;
  verdict: Verdict;
  findings: Finding[];
  connectError?: string;
}

function serverLine(result: CheckSummary): string {
  const server = result.server;
  if (!server?.name) {
    return "server: unknown";
  }
  const version = server.version ? ` ${server.version}` : "";
  const protocol = server.protocolVersion ? ` (${server.protocolVersion})` : "";
  return `server: ${server.name}${version}${protocol}`;
}

function findingLines(finding: Finding): string[] {
  const lines = [
    `  ${finding.id}  ${finding.severity.padEnd(7)}  ${finding.title}`,
    `    ${finding.detail}`,
  ];
  if (finding.tool) {
    lines.push(`    tool: ${finding.tool}`);
  }
  if (finding.resourceUri) {
    lines.push(`    resource: ${finding.resourceUri}`);
  }
  lines.push(`    fix: ${finding.fix}`);
  return lines;
}

export function checkText(
  result: CheckSummary,
  title = "MCP Inspector: apps check",
): string {
  const lines = [title, serverLine(result)];

  if (result.connectError) {
    lines.push(`verdict: COULD NOT CONNECT`, `  ${result.connectError}`);
    return lines.join("\n");
  }

  lines.push(
    result.verdict.ok
      ? "verdict: OK"
      : `verdict: FAILED${result.verdict.stoppedAt ? ` at ${result.verdict.stoppedAt}` : ""}`,
    `  ${result.verdict.summary}`,
  );

  if (result.findings.length === 0) {
    lines.push("", "findings: none");
  } else {
    lines.push("", `findings: ${result.findings.length}`);
    for (const finding of result.findings) {
      lines.push(...findingLines(finding));
    }
  }

  return lines.join("\n");
}

export function toolsText(tools: Array<{ name?: string; description?: string }>): string {
  if (tools.length === 0) {
    return "No tools.";
  }
  return tools
    .map((tool) => `${tool.name ?? "(unnamed)"}${tool.description ? `  — ${tool.description}` : ""}`)
    .join("\n");
}

export function skillsText(
  skills: Array<{
    uri?: string;
    frontmatter?: { name?: string; description?: string };
  }>,
): string {
  if (skills.length === 0) {
    return "No skills.";
  }
  return skills
    .map((skill) => {
      const name = skill.frontmatter?.name ?? skill.uri ?? "(unnamed)";
      const description = skill.frontmatter?.description
        ? `  — ${skill.frontmatter.description}`
        : "";
      return `${name}${description}\n  ${skill.uri ?? ""}`;
    })
    .join("\n");
}

export function skillText(skill: {
  uri?: string;
  frontmatter?: { name?: string; description?: string };
}): string {
  return skillsText([skill]);
}

export function skillDirectoryText(
  uri: string,
  resources: Array<{
    uri?: string;
    name?: string;
    mimeType?: string;
    size?: number;
  }>,
): string {
  const lines = [uri];
  if (resources.length === 0) {
    lines.push("  (empty directory)");
  }
  for (const resource of resources) {
    const isDirectory = resource.mimeType === "inode/directory";
    const rawName = resource.name ?? resource.uri ?? "(unnamed)";
    const name =
      rawName + (isDirectory && !rawName.endsWith("/") ? "/" : "");
    const details = [resource.uri, resource.mimeType].filter(Boolean).join(" · ");
    lines.push(`  ${name}${details ? `  ${details}` : ""}`);
  }
  return lines.join("\n");
}

export function bodyText(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
