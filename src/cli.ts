#!/usr/bin/env node
import { parseArgs, stringFlag, boolFlag, listFlag } from "./utils/args.ts";
import { assertLedgerRootIsNotToolRepository, ledgerRoot } from "./paths.ts";
import { initLedger } from "./init.ts";
import { appendIssue, createChildrenFromEpic, createIssue, listIssues, moveIssue, summarizeEpic } from "./ledger.ts";
import { buildContextPack } from "./context.ts";
import { applyPatchFromRun, createRun, executeRun, exportRunPrompt, finishRun } from "./run.ts";
import { syncLedger } from "./sync.ts";
import { validateDeliveryStatus, workCheckpoint, workDeliver, workExecute, workResume, workStart } from "./work.ts";
import type { IssueStatus, IssueType } from "./models.ts";

function help(): string {
  return `miniteam CLI

Usage:
  mt --home <ledger-repo> <command>
  mt home
  mt init [--home <ledger-repo>]
  mt sync
  mt issue create --title <title> [--project example-project]
  mt issue append <id> --message <text>
  mt issue status [--status open] [--project example-project]
  mt issue close <id>
  mt issue move <id> --status <open|in-progress|blocked|review|closed>
  mt epic create --title <title> [--project example-project]
  mt epic split <id> --items "Task A;Task B"
  mt epic summary <id>
  mt context build <id> [--max-chars 60000]
  mt run create <id> --role coordinator
  mt run prompt <id> [--role developer] [--patch-proposal]
  mt run exec <id> [--role developer] [--model gpt-5.5]
  mt run apply-patch <run-id> [--verify] [--follow-up-role developer]
  mt run complete <run-id> --summary <text>
  mt run fail <run-id> --summary <text>
  mt work start <id> [--no-switch] [--allow-dirty]
  mt work resume <id>
  mt work execute <id> --until review
  mt work checkpoint <id> [--message "feat(scope): summary"] [--files a,b] [--verify] [--push]
  mt work deliver <id> --business-accepted [--base main] [--verify] [--push] [--status review|closed]
`;
}

function splitGlobalArgs(argv: string[]): { home?: string; args: string[] } {
  const args: string[] = [];
  let home: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--home") {
      home = argv[index + 1];
      index += 1;
    } else if (arg.startsWith("--home=")) {
      home = arg.slice("--home=".length);
    } else {
      args.push(arg);
    }
  }
  return { home, args };
}

function requireArg(value: string | undefined, name: string): string {
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

async function main(argv: string[]): Promise<void> {
  const global = splitGlobalArgs(argv);
  const [domain, action, ...rest] = global.args;
  const root = ledgerRoot(process.cwd(), global.home);
  const parsed = parseArgs(rest);

  if (!domain || domain === "help" || domain === "--help" || domain === "-h") {
    console.log(help());
    return;
  }

  if (domain === "init") {
    const initRoot = ledgerRoot(process.cwd(), global.home ?? stringFlag(parsed.flags, "home"));
    assertLedgerRootIsNotToolRepository(initRoot);
    const created = await initLedger(initRoot);
    console.log(`Initialized miniteam ledger at ${initRoot}`);
    console.log(created.map((item) => `- ${item}`).join("\n"));
    return;
  }

  if (domain === "home") {
    console.log(root);
    return;
  }

  assertLedgerRootIsNotToolRepository(root);

  if (domain === "sync") {
    console.log(await syncLedger(root));
    return;
  }

  if (domain === "issue") {
    if (action === "create") {
      const title = requireArg(stringFlag(parsed.flags, "title") ?? parsed.positional.join(" "), "--title");
      const issue = await createIssue(root, {
        title,
        project: stringFlag(parsed.flags, "project"),
        repo: stringFlag(parsed.flags, "repo"),
        branch: stringFlag(parsed.flags, "branch"),
        type: (stringFlag(parsed.flags, "type") as IssueType | undefined) ?? "task",
        priority: stringFlag(parsed.flags, "priority"),
        source: stringFlag(parsed.flags, "source"),
        goal: stringFlag(parsed.flags, "goal")
      });
      console.log(`${issue.frontmatter.id} ${issue.path}`);
      return;
    }

    if (action === "append") {
      const id = requireArg(parsed.positional[0], "issue id");
      const message = requireArg(stringFlag(parsed.flags, "message") ?? parsed.positional.slice(1).join(" "), "--message");
      const issue = await appendIssue(root, id, message);
      console.log(`Appended to ${issue.frontmatter.id}`);
      return;
    }

    if (action === "status") {
      const records = await listIssues(root, {
        status: stringFlag(parsed.flags, "status"),
        project: stringFlag(parsed.flags, "project")
      });
      for (const issue of records) {
        console.log(`${issue.frontmatter.id}\t${issue.frontmatter.status}\t${issue.frontmatter.project ?? "-"}\t${issue.frontmatter.title}`);
      }
      return;
    }

    if (action === "close") {
      const id = requireArg(parsed.positional[0], "issue id");
      const issue = await moveIssue(root, id, "closed");
      console.log(`Closed ${issue.frontmatter.id}`);
      return;
    }

    if (action === "move") {
      const id = requireArg(parsed.positional[0], "issue id");
      const status = requireArg(stringFlag(parsed.flags, "status"), "--status") as IssueStatus;
      const issue = await moveIssue(root, id, status);
      console.log(`Moved ${issue.frontmatter.id} to ${status}`);
      return;
    }
  }

  if (domain === "epic") {
    if (action === "create") {
      const title = requireArg(stringFlag(parsed.flags, "title") ?? parsed.positional.join(" "), "--title");
      const issue = await createIssue(root, {
        title,
        project: stringFlag(parsed.flags, "project"),
        repo: stringFlag(parsed.flags, "repo"),
        type: "epic",
        source: stringFlag(parsed.flags, "source"),
        goal: stringFlag(parsed.flags, "goal")
      });
      console.log(`${issue.frontmatter.id} ${issue.path}`);
      return;
    }

    if (action === "split") {
      const id = requireArg(parsed.positional[0], "epic id");
      const items = (stringFlag(parsed.flags, "items") ?? parsed.positional.slice(1).join(";"))
        .split(";")
        .map((item) => item.trim())
        .filter(Boolean);
      if (items.length === 0) throw new Error("Provide child task titles with --items \"Task A;Task B\".");
      const children = await createChildrenFromEpic(root, id, items);
      console.log(children.map((child) => `${child.frontmatter.id}\t${child.frontmatter.title}`).join("\n"));
      return;
    }

    if (action === "summary") {
      const id = requireArg(parsed.positional[0], "epic id");
      console.log(await summarizeEpic(root, id));
      return;
    }
  }

  if (domain === "context" && action === "build") {
    const id = requireArg(parsed.positional[0], "issue id");
    const maxChars = Number(stringFlag(parsed.flags, "maxChars") ?? "60000");
    console.log(await buildContextPack(root, id, maxChars));
    return;
  }

  if (domain === "run" && action === "create") {
    const id = requireArg(parsed.positional[0], "issue id");
    const role = stringFlag(parsed.flags, "role") ?? "coordinator";
    const run = await createRun(root, id, role);
    console.log(`${run.run_id}\t${run.status}\t${run.context_pack}`);
    return;
  }

  if (domain === "run" && action === "prompt") {
    const id = requireArg(parsed.positional[0], "issue id");
    console.log(await exportRunPrompt(root, id, {
      role: stringFlag(parsed.flags, "role"),
      instructions: stringFlag(parsed.flags, "instructions"),
      patchProposal: boolFlag(parsed.flags, "patchProposal")
    }));
    return;
  }

  if (domain === "run" && action === "exec") {
    const id = requireArg(parsed.positional[0], "issue id");
    console.log(await executeRun(root, id, {
      role: stringFlag(parsed.flags, "role"),
      model: stringFlag(parsed.flags, "model"),
      instructions: stringFlag(parsed.flags, "instructions"),
      patchProposal: boolFlag(parsed.flags, "patchProposal")
    }));
    return;
  }

  if (domain === "run" && action === "apply-patch") {
    const runId = requireArg(parsed.positional[0], "run id");
    console.log(await applyPatchFromRun(root, runId, {
      verify: boolFlag(parsed.flags, "verify"),
      followUpRole: stringFlag(parsed.flags, "followUpRole")
    }));
    return;
  }

  if (domain === "run" && (action === "complete" || action === "fail" || action === "block")) {
    const runId = requireArg(parsed.positional[0], "run id");
    const summary = requireArg(stringFlag(parsed.flags, "summary") ?? parsed.positional.slice(1).join(" "), "--summary");
    const status = action === "complete" ? "completed" : action === "fail" ? "failed" : "blocked";
    const run = await finishRun(root, runId, status, summary);
    console.log(`${run.run_id}\t${run.status}`);
    return;
  }

  if (domain === "work") {
    if (action === "start") {
      const id = requireArg(parsed.positional[0], "issue id");
      console.log(await workStart(root, id, {
        noSwitch: boolFlag(parsed.flags, "noSwitch"),
        allowDirty: boolFlag(parsed.flags, "allowDirty")
      }));
      return;
    }

    if (action === "resume") {
      const id = requireArg(parsed.positional[0], "issue id");
      console.log(await workResume(root, id));
      return;
    }

    if (action === "execute") {
      const id = requireArg(parsed.positional[0], "issue id");
      console.log(await workExecute(root, id, {
        until: stringFlag(parsed.flags, "until")
      }));
      return;
    }

    if (action === "checkpoint") {
      const id = requireArg(parsed.positional[0], "issue id");
      console.log(await workCheckpoint(root, id, {
        message: stringFlag(parsed.flags, "message"),
        files: listFlag(parsed.flags, "files"),
        push: boolFlag(parsed.flags, "push"),
        verify: boolFlag(parsed.flags, "verify")
      }));
      return;
    }

    if (action === "deliver") {
      const id = requireArg(parsed.positional[0], "issue id");
      console.log(await workDeliver(root, id, {
        businessAccepted: boolFlag(parsed.flags, "businessAccepted"),
        base: stringFlag(parsed.flags, "base"),
        push: boolFlag(parsed.flags, "push"),
        verify: boolFlag(parsed.flags, "verify"),
        status: validateDeliveryStatus(stringFlag(parsed.flags, "status"))
      }));
      return;
    }
  }

  throw new Error(`Unknown command: ${[domain, action].filter(Boolean).join(" ")}`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
