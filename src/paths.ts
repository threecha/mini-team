import { cwd } from "node:process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";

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

export function looksLikeToolRepository(root: string): boolean {
  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath) || !existsSync(join(root, "src", "cli.ts"))) return false;
  try {
    const packageJson = JSON.parse(readFileSync(packagePath, "utf8")) as { name?: string };
    return packageJson.name === "miniteam";
  } catch {
    return false;
  }
}

export function assertLedgerRootIsNotToolRepository(root: string): void {
  if (!looksLikeToolRepository(root)) return;
  throw new Error(
    `Refusing to use the miniteam tool repository as the ledger root: ${root}\n` +
    "Use --home, MINITEAM_HOME, or a separate directory containing .miniteam.yml."
  );
}

export const STATUS_DIRS = ["open", "in-progress", "blocked", "review", "closed"] as const;

export function issueDir(root: string, status: string): string {
  return join(root, "issues", status);
}

export function epicDir(root: string): string {
  return join(root, "issues", "epics");
}
