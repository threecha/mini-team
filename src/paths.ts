import { cwd } from "node:process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { existsSync } from "node:fs";

export function defaultLedgerRoot(): string {
  return join(homedir(), ".miniteam-ledger");
}

export function ledgerRoot(start = cwd(), explicitHome?: string): string {
  if (explicitHome) return resolve(explicitHome);
  if (process.env.MINITEAM_HOME) return resolve(process.env.MINITEAM_HOME);
  let current = resolve(start);
  while (true) {
    if (existsSync(join(current, ".miniteam.yml"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return defaultLedgerRoot();
    current = parent;
  }
}

export const STATUS_DIRS = ["open", "in-progress", "blocked", "review", "closed"] as const;

export function issueDir(root: string, status: string): string {
  return join(root, "issues", status);
}

export function epicDir(root: string): string {
  return join(root, "issues", "epics");
}
