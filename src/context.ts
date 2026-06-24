import { join, relative } from "node:path";
import { existsSync } from "node:fs";
import type { IssueRecord, ProjectConfig } from "./models.ts";
import { currentBranch, currentCommit, gitStatus } from "./git.ts";
import { findIssue, loadProject } from "./ledger.ts";
import { ensureDir, readText, writeText } from "./utils/fs.ts";
import { timestampId } from "./utils/time.ts";

function trimToBudget(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[context trimmed to ${maxChars} characters]\n`;
}

function recentProgress(body: string): string {
  const marker = "## Progress Log";
  const index = body.indexOf(marker);
  const section = index === -1 ? body : body.slice(index);
  return section.split(/\r?\n/).slice(0, 80).join("\n");
}

async function projectSnapshot(project?: ProjectConfig): Promise<string> {
  if (!project?.repo || !existsSync(project.repo)) return "No project repository available on this computer.";
  const lines = [
    `Repo: ${project.repo}`,
    `Branch: ${await currentBranch(project.repo).catch(() => "unknown")}`,
    `Commit: ${await currentCommit(project.repo).catch(() => "unknown")}`,
    "",
    "Git status:",
    await gitStatus(project.repo).catch((error) => `Unable to read git status: ${error.message}`)
  ];
  return lines.join("\n");
}

async function readFirstFiles(project?: ProjectConfig, maxCharsPerFile = 4000): Promise<string> {
  if (!project?.repo || !project.read_first) return "No read_first files configured.";
  const parts: string[] = [];
  for (const file of project.read_first) {
    const path = join(project.repo, file);
    if (!existsSync(path)) {
      parts.push(`### ${file}\nMissing on this computer.`);
      continue;
    }
    const text = await readText(path);
    parts.push(`### ${file}\n${trimToBudget(text, maxCharsPerFile)}`);
  }
  return parts.join("\n\n");
}

export async function buildContextPack(root: string, issueId: string, maxChars = 60_000): Promise<string> {
  const issue: IssueRecord = await findIssue(root, issueId);
  const project = await loadProject(root, issue.frontmatter.project);
  const outDir = join(root, "contexts", issue.frontmatter.id);
  await ensureDir(outDir);
  const outPath = join(outDir, `context-${timestampId()}.md`);
  const content = trimToBudget(`# Context Pack: ${issue.frontmatter.id}

## Run Goal

Continue the current minimal verifiable task. Use this pack as bounded context; read referenced files only when needed.

## Issue

- Title: ${issue.frontmatter.title}
- Status: ${issue.frontmatter.status}
- Type: ${issue.frontmatter.type}
- Project: ${issue.frontmatter.project ?? "none"}
- Branch: ${issue.frontmatter.branch ?? "none"}
- Parent: ${issue.frontmatter.parent ?? "none"}

## Issue Body

${trimToBudget(issue.body, 16_000)}

## Recent Progress

${trimToBudget(recentProgress(issue.body), 8_000)}

## Project Snapshot

${await projectSnapshot(project)}

## Project Rules Snapshot

${await readFirstFiles(project)}

## Output Contract

- Summarize what changed or why work is blocked.
- Record files touched and verification commands.
- Append a checkpoint to the issue instead of relying on chat history.
- Do not include AI/tool attribution in commits or delivery text.
`, maxChars);
  await writeText(outPath, content);
  return relative(root, outPath);
}
