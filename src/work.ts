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

export interface AcceptedRunSnapshot {
  requiredRoles: string[];
  acceptedRoles: string[];
  missingRoles: string[];
  acceptedRuns: AgentRun[];
}

export async function inspectAcceptedRuns(root: string, issueId: string, roles: string[], passPhrase: string): Promise<AcceptedRunSnapshot> {
  const requiredRoles = roles.map(normalizeRole).filter(Boolean);
  const runs = await listIssueRuns(root, issueId);
  const acceptedByRole = new Map<string, AgentRun>();
  for (const run of runs) {
    if (!runPassesAcceptance(run, passPhrase)) continue;
    const role = normalizeRole(run.role);
    if (!acceptedByRole.has(role)) acceptedByRole.set(role, run);
  }

  const acceptedRoles = requiredRoles.filter((role) => acceptedByRole.has(role));
  const missingRoles = requiredRoles.filter((role) => !acceptedByRole.has(role));
  const acceptedRuns = acceptedRoles.map((role) => acceptedByRole.get(role)).filter((run): run is AgentRun => Boolean(run));
  return { requiredRoles, acceptedRoles, missingRoles, acceptedRuns };
}

async function requireAcceptedRuns(root: string, issueId: string, roles: string[], passPhrase: string, label: string): Promise<AgentRun[]> {
  const snapshot = await inspectAcceptedRuns(root, issueId, roles, passPhrase);
  if (snapshot.requiredRoles.length === 0) return [];
  if (snapshot.missingRoles.length > 0) {
    throw new Error([
      `${label} requires accepted agent runs.`,
      `Missing accepted roles: ${snapshot.missingRoles.join(", ")}`,
      `Complete one run per role and include "${passPhrase}" in each run summary.`
    ].join("\n"));
  }

  return snapshot.acceptedRuns;
}

async function requireAgentAcceptance(root: string, issueId: string, project?: ProjectConfig): Promise<void> {
  if (!project?.require_acceptance_before_checkpoint) return;
  const requiredRoles = project.required_acceptance_roles?.map(normalizeRole).filter(Boolean) ?? [];
  if (requiredRoles.length === 0) return;

  const passPhrase = project.acceptance_pass_phrase ?? "ACCEPTED";
  await requireAcceptedRuns(root, issueId, requiredRoles, passPhrase, "Checkpoint");
}

function defaultBaseBranch(project?: ProjectConfig): string {
  return project?.default_base_branch ?? "main";
}

function executeAcceptanceRoles(project?: ProjectConfig): string[] {
  return (project?.required_acceptance_roles ?? ["product", "developer", "tester"])
    .map(normalizeRole)
    .filter(Boolean);
}

async function safeRepoSnapshot(project?: ProjectConfig): Promise<string[]> {
  if (!project?.repo) return ["Repo: unconfigured"];
  const branch = await currentBranch(project.repo).catch((error) => `unknown (${error instanceof Error ? error.message : String(error)})`);
  const commit = await currentCommit(project.repo).catch((error) => `unknown (${error instanceof Error ? error.message : String(error)})`);
  const status = await gitStatus(project.repo).catch((error) => error instanceof Error ? error.message : String(error));
  return [
    `Repo: \`${project.repo}\``,
    `Current branch: \`${branch}\``,
    `Current commit: \`${commit}\``,
    "Git status:",
    "```",
    status || "clean",
    "```"
  ];
}

function validateDeliveryStatus(status?: string): IssueStatus | undefined {
  if (!status) return undefined;
  if (status === "review" || status === "closed") return status;
  throw new Error("Delivery status must be review or closed.");
}

export async function workExecute(root: string, issueId: string, options: { until?: string } = {}): Promise<string> {
  const until = options.until ?? "review";
  if (until !== "review") {
    throw new Error("Read-only work execute currently supports --until review only.");
  }

  const issue = await findIssue(root, issueId);
  const project = await loadProject(root, issue.frontmatter.project);
  const passPhrase = project?.acceptance_pass_phrase ?? "ACCEPTED";
  const acceptance = await inspectAcceptedRuns(root, issueId, executeAcceptanceRoles(project), passPhrase);
  const review = await inspectAcceptedRuns(root, issueId, project?.required_delivery_review_roles ?? [], passPhrase);
  const repoSnapshot = await safeRepoSnapshot(project);

  let executionState: string;
  let nextRole = "none";
  let nextAction: string;
  let reason: string;

  if (acceptance.missingRoles.length > 0) {
    nextRole = acceptance.missingRoles[0];
    executionState = "needs-agent-acceptance";
    nextAction = `run ${nextRole} agent`;
    reason = `Missing accepted ${nextRole} AgentRun for issue acceptance.`;
  } else if (review.missingRoles.length > 0) {
    nextRole = review.missingRoles[0];
    executionState = "review";
    nextAction = `run ${nextRole} delivery review`;
    reason = `Delivery review pending; missing accepted ${nextRole} AgentRun.`;
  } else if (review.requiredRoles.length > 0) {
    executionState = "deliver-ready";
    nextAction = "wait for explicit business acceptance, then run mt work deliver";
    reason = "Issue acceptance and configured delivery review are accepted.";
  } else {
    executionState = "review-ready";
    nextAction = "review accepted work";
    reason = "Required product, developer, and tester acceptance roles are accepted.";
  }

  const lines = [
    `Work execute coordinator decision for ${issue.frontmatter.id}.`,
    `Until: \`${until}\``,
    `Execution state: \`${executionState}\``,
    `Next role: \`${nextRole}\``,
    `Next action: ${nextAction}`,
    `Reason: ${reason}`,
    `Accepted issue roles: ${acceptance.acceptedRoles.join(", ") || "none"}`,
    `Missing issue roles: ${acceptance.missingRoles.join(", ") || "none"}`,
    `Accepted delivery review roles: ${review.acceptedRoles.join(", ") || "none"}`,
    `Missing delivery review roles: ${review.missingRoles.join(", ") || "none"}`,
    ...repoSnapshot
  ];

  await appendIssue(root, issueId, lines.join("\n"));

  return lines.join("\n");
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
