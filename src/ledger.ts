import { basename, join } from "node:path";
import type { IssueFrontmatter, IssueRecord, IssueStatus, IssueType, ProjectConfig } from "./models.ts";
import { epicDir, issueDir, STATUS_DIRS } from "./paths.ts";
import { ensureDir, exists, listFiles, moveFile, readText, writeText } from "./utils/fs.ts";
import { parseMarkdown, parseYaml, stringifyMarkdown } from "./utils/frontmatter.ts";
import { nowIso, timestampId } from "./utils/time.ts";
import { slugify } from "./utils/slug.ts";
import { epicTemplate, issueTemplate, render } from "./templates.ts";

export interface CreateIssueInput {
  title: string;
  project?: string;
  repo?: string;
  branch?: string;
  type?: IssueType;
  priority?: string;
  source?: string;
  goal?: string;
  parent?: string;
}

function issueFileName(id: string, title: string): string {
  return `${id}-${slugify(title)}.md`;
}

export async function createIssue(root: string, input: CreateIssueInput): Promise<IssueRecord> {
  const idPrefix = input.type === "epic" ? "EPIC" : "ISSUE";
  const id = `${idPrefix}-${timestampId()}`;
  const createdAt = nowIso();
  const frontmatter: IssueFrontmatter = {
    id,
    title: input.title,
    status: input.type === "epic" ? "epic" : "open",
    type: input.type ?? "task",
    project: input.project,
    repo: input.repo,
    branch: input.branch,
    priority: input.priority ?? "normal",
    created_at: createdAt,
    updated_at: createdAt,
    parent: input.parent
  };
  const body = render(input.type === "epic" ? epicTemplate : issueTemplate, {
    title: input.title,
    goal: input.goal ?? "TBD",
    source: input.source ?? "manual",
    branch: input.branch ?? "TBD",
    created_at: createdAt
  });
  const dir = input.type === "epic" ? epicDir(root) : issueDir(root, "open");
  const path = join(dir, issueFileName(id, input.title));
  await writeText(path, stringifyMarkdown(frontmatter, body));
  return { path, frontmatter, body };
}

export async function readIssueFile(path: string): Promise<IssueRecord> {
  const parsed = parseMarkdown<IssueFrontmatter>(await readText(path));
  return { path, frontmatter: parsed.frontmatter, body: parsed.body };
}

export async function findIssue(root: string, id: string): Promise<IssueRecord> {
  const allDirs = [epicDir(root), ...STATUS_DIRS.map((status) => issueDir(root, status))];
  for (const dir of allDirs) {
    for (const file of await listFiles(dir)) {
      if (!file.endsWith(".md")) continue;
      if (basename(file).startsWith(`${id}-`) || basename(file) === `${id}.md`) {
        return readIssueFile(file);
      }
    }
  }
  throw new Error(`Issue not found: ${id}`);
}

export async function listIssues(root: string, options: { status?: string; project?: string } = {}): Promise<IssueRecord[]> {
  const dirs = options.status
    ? [options.status === "epic" ? epicDir(root) : issueDir(root, options.status)]
    : [epicDir(root), ...STATUS_DIRS.map((item) => issueDir(root, item))];
  const records: IssueRecord[] = [];
  for (const dir of dirs) {
    for (const file of await listFiles(dir)) {
      if (!file.endsWith(".md")) continue;
      const issue = await readIssueFile(file);
      if (!options.project || issue.frontmatter.project === options.project) {
        records.push(issue);
      }
    }
  }
  return records.sort((left, right) => left.frontmatter.created_at.localeCompare(right.frontmatter.created_at));
}

export async function saveIssue(issue: IssueRecord): Promise<void> {
  issue.frontmatter.updated_at = nowIso();
  await writeText(issue.path, stringifyMarkdown(issue.frontmatter, issue.body));
}

export async function appendIssue(root: string, id: string, message: string, heading = "Progress Log"): Promise<IssueRecord> {
  const issue = await findIssue(root, id);
  const entry = `\n### ${nowIso()}\n${message.trim().split(/\r?\n/).map((line) => line.startsWith("-") ? line : `- ${line}`).join("\n")}\n`;
  const marker = `## ${heading}`;
  if (issue.body.includes(marker)) {
    issue.body = issue.body.replace(marker, `${marker}\n${entry}`);
  } else {
    issue.body += `\n${marker}\n${entry}`;
  }
  await saveIssue(issue);
  return issue;
}

export async function moveIssue(root: string, id: string, status: IssueStatus): Promise<IssueRecord> {
  const issue = await findIssue(root, id);
  if (issue.frontmatter.type === "epic") {
    throw new Error("Epics stay in issues/epics. Append progress instead of moving them.");
  }
  issue.frontmatter.status = status;
  issue.frontmatter.updated_at = nowIso();
  const nextPath = join(issueDir(root, status), basename(issue.path));
  await writeText(issue.path, stringifyMarkdown(issue.frontmatter, issue.body));
  await moveFile(issue.path, nextPath);
  return readIssueFile(nextPath);
}

export async function loadProject(root: string, key?: string): Promise<ProjectConfig | undefined> {
  if (!key) return undefined;
  const path = join(root, "projects", `${key}.yml`);
  if (!exists(path)) return undefined;
  return parseYaml(await readText(path)) as unknown as ProjectConfig;
}

export async function createChildrenFromEpic(root: string, epicId: string, titles: string[]): Promise<IssueRecord[]> {
  const epic = await findIssue(root, epicId);
  const children: IssueRecord[] = [];
  for (const title of titles.filter(Boolean)) {
    children.push(await createIssue(root, {
      title,
      project: epic.frontmatter.project,
      repo: epic.frontmatter.repo,
      type: "task",
      parent: epic.frontmatter.id
    }));
  }
  const childIds = children.map((child) => child.frontmatter.id);
  epic.frontmatter.children = [...(epic.frontmatter.children ?? []), ...childIds];
  epic.body += `\n## Split Result ${nowIso()}\n${childIds.map((childId) => `- ${childId}`).join("\n")}\n`;
  await saveIssue(epic);
  return children;
}

export async function summarizeEpic(root: string, epicId: string): Promise<string> {
  const epic = await findIssue(root, epicId);
  if (epic.frontmatter.type !== "epic") throw new Error(`${epicId} is not an epic.`);
  const childIds = epic.frontmatter.children ?? [];
  const children = await Promise.all(childIds.map((childId) => findIssue(root, childId).catch(() => undefined)));
  const foundChildren = children.filter((child): child is IssueRecord => Boolean(child));
  const counts = new Map<string, number>();
  for (const child of foundChildren) {
    counts.set(child.frontmatter.status, (counts.get(child.frontmatter.status) ?? 0) + 1);
  }
  const statusSummary = [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([status, count]) => `${status}: ${count}`)
    .join(", ") || "no child issues";
  const missing = childIds.length - foundChildren.length;
  const childLines = foundChildren.map((child) => {
    return `- ${child.frontmatter.id}\t${child.frontmatter.status}\t${child.frontmatter.project ?? "-"}\t${child.frontmatter.title}`;
  });
  return `Epic ${epic.frontmatter.id}: ${epic.frontmatter.title}

Children: ${foundChildren.length}${missing ? ` (${missing} missing)` : ""}
Status: ${statusSummary}

${childLines.join("\n") || "No child issues yet."}`;
}
