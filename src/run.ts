import { hostname } from "node:os";
import { basename, join, relative } from "node:path";
import type { AgentRun, AgentRunStatus } from "./models.ts";
import { buildContextPack } from "./context.ts";
import { appendIssue, findIssue } from "./ledger.ts";
import { acquireLease, releaseLease } from "./lease.ts";
import { ensureDir, listFiles, readText, writeText } from "./utils/fs.ts";
import { nowIso, timestampId } from "./utils/time.ts";

function runDir(root: string, issueId: string): string {
  return join(root, "runs", issueId);
}

function runPath(root: string, issueId: string, runId: string): string {
  return join(runDir(root, issueId), `${runId}.json`);
}

function outputPath(root: string, issueId: string, runId: string): string {
  return join(runDir(root, issueId), `${runId}-output.md`);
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

export async function executeRun(root: string, issueId: string, options: {
  role?: string;
  model?: string;
  instructions?: string;
  apiKey?: string;
} = {}): Promise<string> {
  const run = await createRun(root, issueId, options.role ?? "developer", "running");
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
  if (!apiKey) {
    await finishRun(root, run.run_id, "blocked", "Missing OPENAI_API_KEY; model execution did not start.");
    throw new Error("OPENAI_API_KEY is required for mt run exec.");
  }

  const contextPath = join(root, run.context_pack ?? "");
  const context = await readText(contextPath);
  const model = options.model ?? defaultModel();
  const instructions = options.instructions ?? [
    `You are the ${run.role} agent for miniteam.`,
    "Use the bounded context pack to work on the issue.",
    "Return a concise execution result with decisions, proposed changes, verification, blockers, and next steps.",
    "Do not claim local files were changed unless the context explicitly proves it."
  ].join("\n");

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
