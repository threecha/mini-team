import { runGit } from "./git.ts";

export async function syncLedger(root: string): Promise<string> {
  const pull = await runGit(root, ["pull", "--rebase"]);
  if (pull.code !== 0) {
    throw new Error(`git pull --rebase failed. Resolve conflicts, then run mt sync again.\n${pull.stderr || pull.stdout}`);
  }
  const push = await runGit(root, ["push"]);
  if (push.code !== 0) {
    throw new Error(`git push failed.\n${push.stderr || push.stdout}`);
  }
  return [pull.stdout, pull.stderr, push.stdout, push.stderr].filter(Boolean).join("\n").trim() || "Already synced.";
}
