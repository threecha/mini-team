import { basename } from "node:path";
import { findIssue, appendIssue, loadProject, saveIssue } from "./ledger.ts";
import { currentBranch, currentCommit, gitStatus, requireGit } from "./git.ts";
import { validateCommitMessage } from "./commit-policy.ts";
import type { ProjectConfig } from "./models.ts";
import { nowIso } from "./utils/time.ts";

function requireRepo(project?: ProjectConfig): string {
  if (!project?.repo) throw new Error("Project repo is not configured.");
  return project.repo;
}

function branchFor(issueId: string, project?: ProjectConfig): string {
  const prefix = project?.branch_prefix ?? "work/";
  return `${prefix}${issueId.toLowerCase()}`;
}

export function isProtectedBranch(branch: string, project?: ProjectConfig): boolean {
  const protectedBranches = new Set(["main", "master", "trunk"]);
  if (project?.default_base_branch) protectedBranches.add(project.default_base_branch);
  return protectedBranches.has(branch);
}

export async function workStart(root: string, issueId: string, options: { noSwitch?: boolean; allowDirty?: boolean } = {}): Promise<string> {
  const issue = await findIssue(root, issueId);
  const project = await loadProject(root, issue.frontmatter.project);
  const repo = requireRepo(project);
  const targetBranch = issue.frontmatter.branch ?? branchFor(issueId, project);
  if (isProtectedBranch(targetBranch, project)) {
    throw new Error(`Refusing to start work on protected branch: ${targetBranch}`);
  }
  const status = await gitStatus(repo);
  if (status.trim() && !options.allowDirty) {
    throw new Error(`Target repo has local changes. Use --allow-dirty if this is expected.\n${status}`);
  }
  if (!options.noSwitch) {
    const current = await currentBranch(repo);
    if (current !== targetBranch) {
      const branches = await requireGit(repo, ["branch", "--list", targetBranch]);
      await requireGit(repo, branches.trim() ? ["switch", targetBranch] : ["switch", "-c", targetBranch]);
    }
  }
  issue.frontmatter.branch = targetBranch;
  await saveIssue(issue);
  await appendIssue(root, issueId, `Work started on branch \`${targetBranch}\` in \`${repo}\`.`);
  return targetBranch;
}

export async function workResume(root: string, issueId: string): Promise<string> {
  const issue = await findIssue(root, issueId);
  const project = await loadProject(root, issue.frontmatter.project);
  const repo = project?.repo ?? issue.frontmatter.repo ?? "unconfigured";
  const branch = issue.frontmatter.branch ?? branchFor(issueId, project);
  const snapshot = project?.repo
    ? `Current local branch: ${await currentBranch(project.repo).catch(() => "unknown")}
Current local commit: ${await currentCommit(project.repo).catch(() => "unknown")}
Git status:
${await gitStatus(project.repo).catch((error) => error.message)}`
    : "No local repo configured.";
  return `Resume ${issue.frontmatter.id}: ${issue.frontmatter.title}

Repo: ${repo}
Branch to inspect: ${branch}

Suggested commands:
  git -C ${repo} fetch
  git -C ${repo} switch ${branch}
  mt context build ${issue.frontmatter.id}

${snapshot}`;
}

export async function workCheckpoint(root: string, issueId: string, options: {
  message?: string;
  files?: string[];
  push?: boolean;
} = {}): Promise<string> {
  const issue = await findIssue(root, issueId);
  const project = await loadProject(root, issue.frontmatter.project);
  const repo = requireRepo(project);
  const branch = await currentBranch(repo);
  const statusBefore = await gitStatus(repo);
  let commit = "not created";

  if (options.message) {
    const errors = validateCommitMessage(options.message);
    if (errors.length) throw new Error(errors.join("\n"));
    if (options.push && isProtectedBranch(branch, project)) {
      throw new Error(`Refusing to push protected branch: ${branch}`);
    }
    const files = options.files?.length ? options.files : statusBefore
      .split(/\r?\n/)
      .map((line) => line.slice(3).trim())
      .filter(Boolean);
    if (files.length === 0) throw new Error("No files to commit.");
    await requireGit(repo, ["add", "--", ...files]);
    await requireGit(repo, ["commit", "-m", options.message]);
    commit = await currentCommit(repo);
    if (options.push) {
      await requireGit(repo, ["push", "-u", "origin", branch]);
    }
  }

  const statusAfter = await gitStatus(repo);
  await appendIssue(root, issueId, `Checkpoint at ${nowIso()}.
- Repo: \`${repo}\`
- Branch: \`${branch}\`
- Commit: \`${commit}\`
- Changed files before checkpoint:
\`\`\`
${statusBefore || "clean"}
\`\`\`
- Current status:
\`\`\`
${statusAfter || "clean"}
\`\`\``);
  return `Checkpoint recorded for ${issueId} on ${basename(repo)}:${branch} (${commit}).`;
}
