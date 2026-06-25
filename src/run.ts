import { hostname } from "node:os";
import { basename, join, relative } from "node:path";
import type { AgentRun, AgentRunStatus, ProjectConfig } from "./models.ts";
import { buildContextPack } from "./context.ts";
import { appendIssue, findIssue, loadProject } from "./ledger.ts";
import { acquireLease, releaseLease } from "./lease.ts";
import { ensureDir, listFiles, readText, writeText } from "./utils/fs.ts";
import { nowIso, timestampId } from "./utils/time.ts";
import { currentBranch, requireGit } from "./git.ts";
import { isProtectedBranch, runProjectVerification } from "./work.ts";

function runDir(root: string, issueId: string): string {
  return join(root, "runs", issueId);
}

function runPath(root: string, issueId: string, runId: string): string {
  return join(runDir(root, issueId), `${runId}.json`);
}

function outputPath(root: string, issueId: string, runId: string): string {
  return join(runDir(root, issueId), `${runId}-output.md`);
}

function promptPath(root: string, issueId: string, runId: string): string {
  return join(runDir(root, issueId), `${runId}-prompt.md`);
}

function proposalPatchPath(root: string, issueId: string, runId: string): string {
  return join(runDir(root, issueId), `${runId}-proposal.patch`);
}

function defaultModel(): string {
  return process.env.MINITEAM_MODEL || "gpt-5.5";
}

function responseApiBaseUrl(): string {
  return (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
}

export async function createRun(root: string, issueId: string, role: string, status: AgentRunStatus = "created"): Promise<AgentRun> {
  const runId = `run-${timestampId()}`;
  const issue = await findIssue(root, issueId);
  const contextPack = await buildContextPack(root, issueId);
  await acquireLease(issue, runId);
  const run: AgentRun = {
    run_id: runId,
    issue_id: issueId,
    role,
    status,
    machine: hostname(),
    project: issue.frontmatter.project,
    context_pack: contextPack,
    input_refs: [issue.path, contextPack],
    output_refs: [],
    started_at: nowIso()
  };
  await ensureDir(runDir(root, issueId));
  await writeText(runPath(root, issueId, runId), `${JSON.stringify(run, null, 2)}\n`);
  return run;
}

export async function readRun(root: string, runId: string): Promise<AgentRun> {
  const runsRoot = join(root, "runs");
  for (const issueDir of await listFilesRecursive(runsRoot)) {
    if (basename(issueDir) === `${runId}.json`) {
      return JSON.parse(await readText(issueDir)) as AgentRun;
    }
  }
  throw new Error(`Run not found: ${runId}`);
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const direct = await listFiles(dir);
  const results = [...direct];
  const issueIds = await listRunIssueDirs(dir);
  for (const issueId of issueIds) {
    results.push(...await listFiles(join(dir, issueId)));
  }
  return results;
}

async function listRunIssueDirs(dir: string): Promise<string[]> {
  try {
    const { readdir, stat } = await import("node:fs/promises");
    const entries = await readdir(dir);
    const result: string[] = [];
    for (const entry of entries) {
      if ((await stat(join(dir, entry))).isDirectory()) result.push(entry);
    }
    return result;
  } catch {
    return [];
  }
}

async function saveRun(root: string, run: AgentRun): Promise<void> {
  await writeText(runPath(root, run.issue_id, run.run_id), `${JSON.stringify(run, null, 2)}\n`);
}

export async function finishRun(root: string, runId: string, status: "completed" | "failed" | "blocked", summary: string): Promise<AgentRun> {
  const run = await readRun(root, runId);
  run.status = status;
  run.summary = summary;
  run.ended_at = nowIso();
  await saveRun(root, run);
  const issue = await findIssue(root, run.issue_id);
  await releaseLease(issue, run.run_id);
  await appendIssue(root, run.issue_id, `Run \`${run.run_id}\` ${status}.
${summary}`);
  return run;
}

function extractResponseText(response: unknown): string {
  const data = response as { output_text?: unknown; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  if (typeof data.output_text === "string") return data.output_text;
  const parts: string[] = [];
  for (const item of data.output ?? []) {
    for (const content of item.content ?? []) {
      if (content.type === "output_text" && content.text) parts.push(content.text);
    }
  }
  return parts.join("\n").trim();
}

function patchProposalInstructions(role: string): string {
  return [
    `You are the ${role} agent for miniteam.`,
    "Use the bounded context pack to propose the smallest safe code change for the issue.",
    "Return a patch proposal only; do not claim files were changed.",
    "Use a single fenced ```diff block containing a unified diff that can be applied with git apply.",
    "After the diff, include only concise verification notes and residual risks if needed."
  ].join("\n");
}

function defaultInstructions(role: string): string {
  return [
    `You are the ${role} agent for miniteam.`,
    "Use the bounded context pack to work on the issue.",
    "Return a concise execution result with decisions, proposed changes, verification, blockers, and next steps.",
    "When proposing code changes, prefer a fenced ```diff block so the user can review and apply it explicitly.",
    "Do not claim local files were changed unless the context explicitly proves it."
  ].join("\n");
}

export async function exportRunPrompt(root: string, issueId: string, options: {
  role?: string;
  instructions?: string;
  patchProposal?: boolean;
} = {}): Promise<string> {
  const role = options.role ?? "developer";
  const run = await createRun(root, issueId, role, "waiting_user");
  const contextPath = join(root, run.context_pack ?? "");
  const context = await readText(contextPath);
  const instructions = options.instructions ?? (options.patchProposal ? patchProposalInstructions(role) : defaultInstructions(role));
  const prompt = `# miniteam Prompt: ${run.run_id}

## Instructions

${instructions}

## Context Pack

${context}
`;
  const outPath = promptPath(root, issueId, run.run_id);
  const outRef = relative(root, outPath);
  await writeText(outPath, prompt);
  run.output_refs = [outRef];
  run.summary = `Prompt exported for ${role}${options.patchProposal ? " patch proposal" : ""}.`;
  await saveRun(root, run);
  await appendIssue(root, issueId, `Run \`${run.run_id}\` prompt exported.
- Role: \`${role}\`
- Prompt: \`${outRef}\`
- Mode: \`${options.patchProposal ? "patch-proposal" : "general"}\``);
  return `Prompt exported for ${run.run_id}: ${outRef}`;
}

function extractFencedDiff(text: string): string | undefined {
  const fence = /```(?:diff|patch)?\s*\n([\s\S]*?)```/gi;
  for (const match of text.matchAll(fence)) {
    const body = match[1].trim();
    if (body.includes("diff --git ") || body.includes("--- a/") || body.includes("+++ b/")) {
      return `${body}\n`;
    }
  }
  return undefined;
}

function extractInlineDiff(text: string): string | undefined {
  const gitDiffIndex = text.indexOf("diff --git ");
  if (gitDiffIndex >= 0) return `${text.slice(gitDiffIndex).trim()}\n`;

  const oldFileIndex = text.indexOf("--- a/");
  const newFileIndex = text.indexOf("+++ b/");
  if (oldFileIndex >= 0 && newFileIndex > oldFileIndex) return `${text.slice(oldFileIndex).trim()}\n`;

  return undefined;
}

export function extractPatchProposal(text: string): string {
  const patch = extractFencedDiff(text) ?? extractInlineDiff(text);
  if (!patch) {
    throw new Error("No unified diff patch proposal found in run output.");
  }
  return patch;
}

function requireRepo(project?: ProjectConfig): string {
  if (!project?.repo) throw new Error("Project repo is not configured.");
  return project.repo;
}

async function createVerificationFollowUp(root: string, issueId: string, role: string, summary: string): Promise<AgentRun> {
  const run = await createRun(root, issueId, role, "blocked");
  run.summary = summary;
  run.ended_at = nowIso();
  await saveRun(root, run);
  const issue = await findIssue(root, issueId);
  await releaseLease(issue, run.run_id);
  await appendIssue(root, issueId, `Run \`${run.run_id}\` created after patch verification failure.
${summary}`);
  return run;
}

export async function applyPatchFromRun(root: string, runId: string, options: {
  verify?: boolean;
  followUpRole?: string;
} = {}): Promise<string> {
  const run = await readRun(root, runId);
  const issue = await findIssue(root, run.issue_id);
  const project = await loadProject(root, issue.frontmatter.project);
  const repo = requireRepo(project);
  const branch = await currentBranch(repo);
  if (isProtectedBranch(branch, project)) {
    throw new Error(`Refusing to apply a patch on protected branch: ${branch}`);
  }

  const outputRef = run.output_refs.find((ref) => ref.endsWith("-output.md")) ?? run.output_refs.at(-1);
  if (!outputRef) throw new Error(`Run ${runId} has no output refs to inspect for a patch proposal.`);
  const output = await readText(join(root, outputRef));
  const patch = extractPatchProposal(output);
  const patchPath = proposalPatchPath(root, run.issue_id, run.run_id);
  const patchRef = relative(root, patchPath);
  await writeText(patchPath, patch);

  await requireGit(repo, ["apply", "--check", patchPath]);
  await requireGit(repo, ["apply", patchPath]);

  let verification = "not requested";
  if (options.verify) {
    try {
      verification = await runProjectVerification(repo, project);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const summary = [
        `Patch from \`${runId}\` was applied, but verification failed.`,
        "",
        "Verification failure:",
        "```",
        message,
        "```"
      ].join("\n");
      const followUp = await createVerificationFollowUp(root, run.issue_id, options.followUpRole ?? "developer", summary);
      await appendIssue(root, run.issue_id, `Patch proposal from \`${runId}\` applied, then verification failed.
- Patch: \`${patchRef}\`
- Follow-up run: \`${followUp.run_id}\``);
      throw new Error(`${summary}\nFollow-up run: ${followUp.run_id}`);
    }
  }

  await appendIssue(root, run.issue_id, `Patch proposal from \`${runId}\` applied.
- Repo: \`${repo}\`
- Branch: \`${branch}\`
- Patch: \`${patchRef}\`
- Verification:
\`\`\`
${verification}
\`\`\``);
  return `Patch proposal from ${runId} applied to ${basename(repo)}:${branch}. Verification: ${options.verify ? "passed" : "not requested"}.`;
}

export async function executeRun(root: string, issueId: string, options: {
  role?: string;
  model?: string;
  instructions?: string;
  apiKey?: string;
  patchProposal?: boolean;
} = {}): Promise<string> {
  const role = options.role ?? "developer";
  const run = await createRun(root, issueId, role, "running");
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) {
    await finishRun(root, run.run_id, "blocked", "Missing OPENAI_API_KEY; model execution did not start.");
    throw new Error("OPENAI_API_KEY is required for mt run exec.");
  }

  const contextPath = join(root, run.context_pack ?? "");
  const context = await readText(contextPath);
  const model = options.model ?? defaultModel();
  const instructions = options.instructions ?? (options.patchProposal ? patchProposalInstructions(role) : defaultInstructions(role));

  let response: Response;
  try {
    response = await fetch(`${responseApiBaseUrl()}/responses`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        input: [
          { role: "developer", content: instructions },
          { role: "user", content: context }
        ]
      })
    });
  } catch (error) {
    await finishRun(root, run.run_id, "failed", `Model request failed before receiving a response: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
  const body = await response.text();
  if (!response.ok) {
    await finishRun(root, run.run_id, "failed", `Model request failed with HTTP ${response.status}.`);
    throw new Error(`OpenAI response failed with HTTP ${response.status}:\n${body}`);
  }

  const parsed = JSON.parse(body) as unknown;
  const output = extractResponseText(parsed);
  if (!output) {
    await finishRun(root, run.run_id, "failed", "Model response did not contain output_text.");
    throw new Error("Model response did not contain output_text.");
  }
  const outPath = outputPath(root, issueId, run.run_id);
  const outRef = relative(root, outPath);
  await writeText(outPath, `${output}\n`);
  run.status = "completed";
  run.ended_at = nowIso();
  run.summary = output.split(/\r?\n/).slice(0, 12).join("\n");
  run.output_refs = [outRef];
  await saveRun(root, run);
  const issue = await findIssue(root, issueId);
  await releaseLease(issue, run.run_id);
  await appendIssue(root, issueId, `Run \`${run.run_id}\` completed by model \`${model}\`.
- Output: \`${outRef}\`

${run.summary}`);
  return `Run ${run.run_id} completed with ${model}. Output: ${outRef}`;
}
