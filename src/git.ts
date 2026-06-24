import { spawn } from "node:child_process";

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function runGit(cwd: string, args: string[]): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => stdout += String(chunk));
    child.stderr.on("data", (chunk) => stderr += String(chunk));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export async function requireGit(cwd: string, args: string[]): Promise<string> {
  const result = await runGit(cwd, args);
  if (result.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed:\n${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

export async function currentBranch(cwd: string): Promise<string> {
  return requireGit(cwd, ["branch", "--show-current"]);
}

export async function currentCommit(cwd: string): Promise<string> {
  return requireGit(cwd, ["rev-parse", "--short", "HEAD"]);
}

export async function gitStatus(cwd: string): Promise<string> {
  return requireGit(cwd, ["status", "--short"]);
}
