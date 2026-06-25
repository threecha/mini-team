import { basename } from "node:path";
import { join } from "node:path";
import { readdir, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { findIssue, appendIssue, loadProject, moveIssue, saveIssue } from "./ledger.ts";
import { currentBranch, currentCommit, gitStatus, requireGit } from "./git.ts";
import { validateCommitMessage } from "./commit-policy.ts";
import type { AgentRun, IssueStatus, ProjectConfig } from "./models.ts";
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

function runShell(cwd: string, command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => stdout += String(chunk));
    child.stderr.on("data", (chunk) => stderr += String(chunk));
    child.on("close", (code) => {
      const output = [stdout.trim(), stderr.trim()].filter(Boolean).join("\n");
      if (code === 0) resolve(output || "ok");
      else reject(new Error(`verification command failed (${code}): ${command}\n${output}`));
    });
  });
}

export async function runProjectVerification(repo: string, project?: ProjectConfig): Promise<string> {
  const commands = Object.entries(project?.verify ?? {});
  if (commands.length === 0) return "not configured";
  const results: string[] = [];
  for (const [name, command] of commands) {
    const output = await runShell(repo, command);
    results.push(`### ${name}
\`\`\`
${output}
\`\`\``);
  }
  return results.join("\n\n");
}

async function listIssueRuns(root: string, issueId: string): Promise<AgentRun[]> {
  const dir = join(root, "runs", issueId);
  try {
    const files = await readdir(dir);
    const runs: AgentRun[] = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const parsed = JSON.parse(await readFile(join(dir, file), "utf8")) as AgentRun;
      runs.push(parsed);
    }
    return runs;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return [];
    throw error;
  }
}

function normalizeRole(role: string): string {
  return role.trim().toLowerCase();
}

function runPassesAcceptance(run: AgentRun, passPhrase: string): boolean {
  return run.status === "completed" && (run.summary ?? "").toLowerCase().includes(passPhrase.toLowerCase());
}

async function requireAgentAcceptance(root: string, issueId: string, project?: ProjectConfig): Promise<void> {
  if (!project?.require_acceptance_before_checkpoint) return;
  const requiredRoles = project.required_acceptance_roles?.map(normalizeRole).filter(Boolean) ?? [];
  if (requiredRoles.length === 0) return;

  const passPhrase = project.acceptance_pass_phrase ?? "ACCEPTED";
  const runs = await listIssueRuns(root, issueId);
  const acceptedRoles = new Set(
    runs
      .filter((run) => runPassesAcceptance(run, passPhrase))
      .map((run) => normalizeRole(run.role))
  );
  const missing = requiredRoles.filter((role) => !acceptedRoles.has(role));
  if (missing.length > 0) {
    throw new Error([
      "Checkpoint requires accepted agent runs before committing or pushing.",
      `Missing accepted roles: ${missing.join(", ")}`,
      `Complete one run per role and include "${passPhrase}" in each run summary.`
    ].join("\n"));
  }
}

function defaultBaseBranch(project?: ProjectConfig): string {
  return project?.default_base_branch ?? "main";
}

function validateDeliveryStatus(status?: string): IssueStatus | undefined {
  if (!status) return undefined;
  if (status === "review" || status === "closed") return status;
  throw new Error("Delivery status must be review or closed.");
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
  verify?: boolean;
} = {}): Promise<string> {
  const issue = await findIssue(root, issueId);
  const project = await loadProject(root, issue.frontmatter.project);
  const repo = requireRepo(project);
  const branch = await currentBranch(repo);
  const statusBefore = await gitStatus(repo);
  let commit = "not created";

  if (options.push && isProtectedBranch(branch, project)) {
    throw new Error(`Refusing to push protected branch: ${branch}`);
  }

  if ((options.message || options.push) && project?.require_verification_before_commit && !options.verify) {
    throw new Error("Project policy requires --verify before committing or pushing a checkpoint.");
  }

  if (options.message || options.push) {
    await requireAgentAcceptance(root, issueId, project);
  }

  let verification = options.verify ? await runProjectVerification(repo, project) : "not requested";

  if (options.message) {
    const errors = validateCommitMessage(options.message);
    if (errors.length) throw new Error(errors.join("\n"));
    const files = options.files?.length ? options.files : statusBefore
      .split(/\r?\n/)
      .map((line) => line.slice(3).trim())
      .filter(Boolean);
    if (files.length === 0) throw new Error("No files to commit.");
    await requireGit(repo, ["add", "--", ...files]);
    await requireGit(repo, ["commit", "-m", options.message]);
    commit = await currentCommit(repo);
  }

  if (options.push) {
    await requireGit(repo, ["push", "-u", project?.remote ?? "origin", branch]);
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
\`\`\`
- Verification:
\`\`\`
${verification}
\`\`\``);
  return `Checkpoint recorded for ${issueId} on ${basename(repo)}:${branch} (${commit}).`;
}

export async function workDeliver(root: string, issueId: string, options: {
  businessAccepted?: boolean;
  base?: string;
  push?: boolean;
  verify?: boolean;
  status?: IssueStatus;
} = {}): Promise<string> {
  if (!options.businessAccepted) {
    throw new Error("Delivery requires --business-accepted to confirm business acceptance.");
  }

  const issue = await findIssue(root, issueId);
  const project = await loadProject(root, issue.frontmatter.project);
  const repo = requireRepo(project);
  const sourceBranch = issue.frontmatter.branch ?? branchFor(issueId, project);
  const baseBranch = options.base ?? defaultBaseBranch(project);
  const remote = project?.remote ?? "origin";

  if (sourceBranch === baseBranch) {
    throw new Error(`Source branch and base branch are both ${baseBranch}; nothing to deliver.`);
  }
  if (isProtectedBranch(sourceBranch, project)) {
    throw new Error(`Refusing to deliver from protected source branch: ${sourceBranch}`);
  }
  if (project?.require_verification_before_commit && !options.verify) {
    throw new Error("Project policy requires --verify before delivery.");
  }

  await requireAgentAcceptance(root, issueId, project);

  const statusBefore = await gitStatus(repo);
  if (statusBefore.trim()) {
    throw new Error(`Target repo has local changes. Deliver from a clean worktree.\n${statusBefore}`);
  }

  await requireGit(repo, ["switch", sourceBranch]);
  const sourceCommit = await currentCommit(repo);
  const verification = options.verify ? await runProjectVerification(repo, project) : "not requested";
  const statusAfterVerify = await gitStatus(repo);
  if (statusAfterVerify.trim()) {
    throw new Error(`Verification left local changes. Commit or discard them before delivery.\n${statusAfterVerify}`);
  }

  await requireGit(repo, ["switch", baseBranch]);
  await requireGit(repo, ["merge", "--ff-only", sourceBranch]);
  const mergeCommit = await currentCommit(repo);

  let pushResult = "not requested";
  if (options.push) {
    await requireGit(repo, ["push", remote, baseBranch]);
    pushResult = `${remote}/${baseBranch}`;
  }

  const finalStatus = await gitStatus(repo);
  await appendIssue(root, issueId, `Delivery closure at ${nowIso()}.
- Business acceptance: confirmed
- Repo: \`${repo}\`
- Source branch: \`${sourceBranch}\`
- Base branch: \`${baseBranch}\`
- Source commit: \`${sourceCommit}\`
- Delivered commit: \`${mergeCommit}\`
- Remote push: \`${pushResult}\`
- Current status:
\`\`\`
${finalStatus || "clean"}
\`\`\`
- Verification:
${verification}`);

  if (options.status) {
    await moveIssue(root, issueId, options.status);
  }

  return `Delivered ${issueId}: ${sourceBranch} -> ${baseBranch} (${mergeCommit}); push ${pushResult}.`;
}

export { validateDeliveryStatus };
