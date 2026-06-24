import { hostname } from "node:os";
import type { IssueRecord } from "./models.ts";
import { addMinutesIso, isExpired } from "./utils/time.ts";
import { saveIssue } from "./ledger.ts";

export async function acquireLease(issue: IssueRecord, runId: string, ttlMinutes = 120): Promise<IssueRecord> {
  const holder = issue.frontmatter.lease_holder;
  const expiresAt = issue.frontmatter.lease_expires_at;
  if (holder && !isExpired(expiresAt) && issue.frontmatter.lease_run_id !== runId) {
    throw new Error(`Issue is leased by ${holder} until ${expiresAt}`);
  }

  issue.frontmatter.lease_holder = hostname();
  issue.frontmatter.lease_run_id = runId;
  issue.frontmatter.lease_expires_at = addMinutesIso(ttlMinutes);
  await saveIssue(issue);
  return issue;
}

export async function releaseLease(issue: IssueRecord, runId?: string): Promise<IssueRecord> {
  if (!runId || issue.frontmatter.lease_run_id === runId) {
    delete issue.frontmatter.lease_holder;
    delete issue.frontmatter.lease_run_id;
    delete issue.frontmatter.lease_expires_at;
    await saveIssue(issue);
  }
  return issue;
}
