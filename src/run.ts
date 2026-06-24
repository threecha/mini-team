import { hostname } from "node:os";
import { join } from "node:path";
import type { AgentRun, AgentRunStatus } from "./models.ts";
import { buildContextPack } from "./context.ts";
import { findIssue } from "./ledger.ts";
import { acquireLease } from "./lease.ts";
import { ensureDir, writeText } from "./utils/fs.ts";
import { nowIso, timestampId } from "./utils/time.ts";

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
  const runDir = join(root, "runs", issueId);
  await ensureDir(runDir);
  await writeText(join(runDir, `${runId}.json`), `${JSON.stringify(run, null, 2)}\n`);
  return run;
}
