import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { initLedger } from "../src/init.ts";
import { appendIssue, createChildrenFromEpic, createIssue, findIssue, listIssues, moveIssue, summarizeEpic } from "../src/ledger.ts";
import { buildContextPack } from "../src/context.ts";
import { applyPatchFromRun, createRun, executeRun, exportRunPrompt, finishRun } from "../src/run.ts";
import { validateCommitMessage } from "../src/commit-policy.ts";
import { isProtectedBranch, workCheckpoint, workDeliver, workExecute } from "../src/work.ts";

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => stdout += String(chunk));
    child.stderr.on("data", (chunk) => stderr += String(chunk));
    child.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`git ${args.join(" ")} failed:\n${stderr || stdout}`));
    });
  });
}

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "miniteam-test-"));
  await initLedger(root);
  return root;
}

async function initGitRepo(repo: string, branch: string): Promise<void> {
  await git(repo, ["init"]);
  await git(repo, ["config", "user.email", "test@example.com"]);
  await git(repo, ["config", "user.name", "Test User"]);
  await writeFile(join(repo, "README.md"), "hello\n");
  await git(repo, ["add", "README.md"]);
  await git(repo, ["commit", "-m", "chore(repo): initial commit"]);
  await git(repo, ["branch", "-M", branch]);
}

async function configureProject(root: string, repo: string, remote = "origin", defaultBaseBranch = "main"): Promise<void> {
  await writeFile(join(root, "projects", "example-project.yml"), `key: example-project
repo: ${repo}
remote: ${remote}
default_base_branch: ${defaultBaseBranch}
`);
}

function runIdFromResult(result: string): string {
  const match = result.match(/(?:Run|for) (run-[^\s:]+)/);
  assert.ok(match, `expected run id in result: ${result}`);
  return match[1];
}

function mt(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["src/cli.ts", ...args], {
      cwd: join(import.meta.dirname, ".."),
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => stdout += String(chunk));
    child.stderr.on("data", (chunk) => stderr += String(chunk));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

async function configureExecuteProject(root: string, repo: string, reviewer = false): Promise<void> {
  await writeFile(join(root, "projects", "example-project.yml"), `key: example-project
repo: ${repo}
default_base_branch: main
required_acceptance_roles:
  - product
  - developer
  - tester
${reviewer ? `required_delivery_review_roles:
  - reviewer
` : ""}acceptance_pass_phrase: ACCEPTED
require_acceptance_before_checkpoint: true
require_verification_before_commit: true
`);
}

async function acceptRole(root: string, issueId: string, role: string): Promise<void> {
  const run = await createRun(root, issueId, role);
  await finishRun(root, run.run_id, "completed", `ACCEPTED ${role}: passed.`);
}

test("CLI help includes work execute", async () => {
  const result = await mt(["--help"]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /mt work execute <id> --until review/);
});

test("issue lifecycle supports create append move close", async () => {
  const root = await tempRoot();
  try {
    const issue = await createIssue(root, { title: "Fix inventory validation", project: "example-project", type: "bug" });
    assert.match(issue.frontmatter.id, /^ISSUE-/);

    await appendIssue(root, issue.frontmatter.id, "Confirmed reproduction steps.");
    const appended = await findIssue(root, issue.frontmatter.id);
    assert.match(appended.body, /Confirmed reproduction steps/);

    const moved = await moveIssue(root, issue.frontmatter.id, "review");
    assert.equal(moved.frontmatter.status, "review");

    const listed = await listIssues(root, { status: "review" });
    assert.equal(listed.length, 1);

    const closed = await moveIssue(root, issue.frontmatter.id, "closed");
    assert.equal(closed.frontmatter.status, "closed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("issue status can filter by project", async () => {
  const root = await tempRoot();
  try {
    await createIssue(root, { title: "Build example flow", project: "example-project" });
    await createIssue(root, { title: "Build website flow", project: "personal-site" });

    const listed = await listIssues(root, { project: "example-project" });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].frontmatter.project, "example-project");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("epic split creates child issues", async () => {
  const root = await tempRoot();
  try {
    const epic = await createIssue(root, { title: "Project workflow overhaul", project: "example-project", type: "epic" });
    const children = await createChildrenFromEpic(root, epic.frontmatter.id, ["Add schema", "Add service"]);
    assert.equal(children.length, 2);
    assert.equal(children[0].frontmatter.parent, epic.frontmatter.id);
    const summary = await summarizeEpic(root, epic.frontmatter.id);
    assert.match(summary, /open: 2/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("context pack and run records are persisted", async () => {
  const root = await tempRoot();
  try {
    const issue = await createIssue(root, { title: "Build bounded context", project: "example-project" });
    const contextPath = await buildContextPack(root, issue.frontmatter.id, 12_000);
    assert.match(contextPath, /^contexts\//);

    const run = await createRun(root, issue.frontmatter.id, "coordinator");
    assert.equal(run.role, "coordinator");
    assert.match(run.context_pack ?? "", /^contexts\//);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("run lifecycle supports model execution and completion", async () => {
  const root = await tempRoot();
  const previousKey = process.env.OPENAI_API_KEY;
  const previousFetch = globalThis.fetch;
  const requests: unknown[] = [];
  try {
    process.env.OPENAI_API_KEY = "test-key";
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ output_text: "Implementation result from model." }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;
    const issue = await createIssue(root, { title: "Execute model run", project: "example-project" });

    const result = await executeRun(root, issue.frontmatter.id, { role: "developer", model: "test-model" });

    assert.match(result, /completed with test-model/);
    assert.equal(requests.length, 1);
    const runsDir = join(root, "runs", issue.frontmatter.id);
    const files = await import("node:fs/promises").then((fs) => fs.readdir(runsDir));
    assert.ok(files.some((file) => file.endsWith("-output.md")));
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.match(refreshed.body, /completed by model `test-model`/);
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    globalThis.fetch = previousFetch;
    await rm(root, { recursive: true, force: true });
  }
});

test("run completion updates status and appends issue progress", async () => {
  const root = await tempRoot();
  try {
    const issue = await createIssue(root, { title: "Complete run", project: "example-project" });
    const run = await createRun(root, issue.frontmatter.id, "reviewer");

    const completed = await finishRun(root, run.run_id, "completed", "Review passed.");

    assert.equal(completed.status, "completed");
    const runFile = JSON.parse(await readFile(join(root, "runs", issue.frontmatter.id, `${run.run_id}.json`), "utf8"));
    assert.equal(runFile.status, "completed");
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.match(refreshed.body, /Review passed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("run prompt exports a patch proposal prompt without applying changes", async () => {
  const root = await tempRoot();
  try {
    const issue = await createIssue(root, { title: "Export patch prompt", project: "example-project" });

    const result = await exportRunPrompt(root, issue.frontmatter.id, { role: "developer", patchProposal: true });

    assert.match(result, /Prompt exported/);
    const runId = runIdFromResult(result);
    const prompt = await readFile(join(root, "runs", issue.frontmatter.id, `${runId}-prompt.md`), "utf8");
    assert.match(prompt, /patch proposal only/);
    assert.match(prompt, /```diff/);
    const runFile = JSON.parse(await readFile(join(root, "runs", issue.frontmatter.id, `${runId}.json`), "utf8"));
    assert.equal(runFile.status, "waiting_user");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("run apply-patch applies reviewed patch proposals from run output", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  const previousKey = process.env.OPENAI_API_KEY;
  const previousFetch = globalThis.fetch;
  try {
    await initGitRepo(repo, "work/issue-patch");
    await configureProject(root, repo);
    process.env.OPENAI_API_KEY = "test-key";
    globalThis.fetch = (async () => new Response(JSON.stringify({
      output_text: `Patch proposal:
\`\`\`diff
--- a/README.md
+++ b/README.md
@@ -1 +1,2 @@
 hello
+patched
\`\`\`
Verification: npm test`
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
    const issue = await createIssue(root, { title: "Apply reviewed patch", project: "example-project" });
    const result = await executeRun(root, issue.frontmatter.id, { role: "developer", model: "test-model", patchProposal: true });
    const runId = runIdFromResult(result);

    const applied = await applyPatchFromRun(root, runId);

    assert.match(applied, /Patch proposal/);
    assert.equal(await readFile(join(repo, "README.md"), "utf8"), "hello\npatched\n");
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.match(refreshed.body, /Patch proposal from `run-/);
    assert.match(refreshed.body, /proposal\.patch/);
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    globalThis.fetch = previousFetch;
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("run apply-patch records blocked follow-up run when verification fails", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  const previousKey = process.env.OPENAI_API_KEY;
  const previousFetch = globalThis.fetch;
  try {
    await initGitRepo(repo, "work/issue-verify-fails");
    await writeFile(join(root, "projects", "example-project.yml"), `key: example-project
repo: ${repo}
default_base_branch: main
verify:
  smoke: node -e "process.exit(1)"
`);
    process.env.OPENAI_API_KEY = "test-key";
    globalThis.fetch = (async () => new Response(JSON.stringify({
      output_text: `\`\`\`diff
--- a/README.md
+++ b/README.md
@@ -1 +1,2 @@
 hello
+needs follow up
\`\`\``
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;
    const issue = await createIssue(root, { title: "Patch needs follow up", project: "example-project" });
    const result = await executeRun(root, issue.frontmatter.id, { role: "developer", model: "test-model", patchProposal: true });
    const runId = runIdFromResult(result);

    await assert.rejects(
      applyPatchFromRun(root, runId, { verify: true, followUpRole: "tester" }),
      /Follow-up run: run-/
    );

    assert.equal(await readFile(join(repo, "README.md"), "utf8"), "hello\nneeds follow up\n");
    const runsDir = join(root, "runs", issue.frontmatter.id);
    const files = await import("node:fs/promises").then((fs) => fs.readdir(runsDir));
    const runFiles = await Promise.all(files.filter((file) => file.endsWith(".json")).map(async (file) => {
      return JSON.parse(await readFile(join(runsDir, file), "utf8"));
    }));
    assert.ok(runFiles.some((run) => run.role === "tester" && run.status === "blocked"));
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.match(refreshed.body, /verification failed/);
    assert.match(refreshed.body, /Follow-up run/);
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    globalThis.fetch = previousFetch;
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("commit message policy blocks attribution", () => {
  assert.deepEqual(validateCommitMessage("fix(schema): align payload"), []);
  assert.deepEqual(validateCommitMessage("fix(ui): repair validation"), []);
  assert.ok(validateCommitMessage("fix: generated by AI").length > 0);
  assert.ok(validateCommitMessage("fix(ui): update Cursor output").length > 0);
  assert.ok(validateCommitMessage("update").length > 0);
});

test("protected branch policy covers main branches and project base branch", () => {
  assert.equal(isProtectedBranch("main"), true);
  assert.equal(isProtectedBranch("master"), true);
  assert.equal(isProtectedBranch("trunk"), true);
  assert.equal(isProtectedBranch("release/main", { key: "example-project", default_base_branch: "release/main" }), true);
  assert.equal(isProtectedBranch("work/issue-1", { key: "example-project", default_base_branch: "release/main" }), false);
});

test("work checkpoint push pushes current branch without creating a commit", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  const remote = await mkdtemp(join(tmpdir(), "miniteam-remote-"));
  try {
    await git(remote, ["init", "--bare"]);
    await initGitRepo(repo, "work/issue-1");
    await git(repo, ["remote", "add", "upstream", remote]);
    await configureProject(root, repo, "upstream");
    const issue = await createIssue(root, { title: "Push checkpoint", project: "example-project" });
    const localCommit = await git(repo, ["rev-parse", "--short", "HEAD"]);

    await workCheckpoint(root, issue.frontmatter.id, { push: true });

    assert.equal(await git(repo, ["rev-parse", "--short", "HEAD"]), localCommit);
    const remoteCommit = await git(remote, ["rev-parse", "--short", "work/issue-1"]);
    assert.equal(remoteCommit, localCommit);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
    await rm(remote, { recursive: true, force: true });
  }
});

test("work checkpoint push rejects protected branches without a commit message", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  const remote = await mkdtemp(join(tmpdir(), "miniteam-remote-"));
  try {
    await git(remote, ["init", "--bare"]);
    await initGitRepo(repo, "main");
    await git(repo, ["remote", "add", "origin", remote]);
    await configureProject(root, repo);
    const issue = await createIssue(root, { title: "Reject protected push", project: "example-project" });

    await assert.rejects(
      workCheckpoint(root, issue.frontmatter.id, { push: true }),
      /Refusing to push protected branch: main/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
    await rm(remote, { recursive: true, force: true });
  }
});

test("work checkpoint verify runs project verification commands", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-verify");
    await configureProject(root, repo);
    await writeFile(join(root, "projects", "example-project.yml"), `key: example-project
repo: ${repo}
default_base_branch: main
verify:
  smoke: node --version
`);
    const issue = await createIssue(root, { title: "Verify checkpoint", project: "example-project" });

    await workCheckpoint(root, issue.frontmatter.id, { verify: true });

    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.match(refreshed.body, /Verification/);
    assert.match(refreshed.body, /smoke/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work checkpoint requires verification and accepted agent roles before commit", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-gate");
    await writeFile(join(root, "projects", "example-project.yml"), `key: example-project
repo: ${repo}
default_base_branch: main
verify:
  smoke: node --version
required_acceptance_roles:
  - product
  - developer
  - tester
acceptance_pass_phrase: ACCEPTED
require_acceptance_before_checkpoint: true
require_verification_before_commit: true
`);
    const issue = await createIssue(root, { title: "Gate checkpoint", project: "example-project" });
    await writeFile(join(repo, "feature.txt"), "ready\n");

    await assert.rejects(
      workCheckpoint(root, issue.frontmatter.id, { message: "feat(gate): add feature" }),
      /requires --verify/
    );

    await assert.rejects(
      workCheckpoint(root, issue.frontmatter.id, { message: "feat(gate): add feature", verify: true }),
      /Missing accepted roles: product, developer, tester/
    );

    for (const role of ["product", "developer", "tester"]) {
      const run = await createRun(root, issue.frontmatter.id, role);
      await finishRun(root, run.run_id, "completed", `ACCEPTED ${role}: passed.`);
    }

    await workCheckpoint(root, issue.frontmatter.id, { message: "feat(gate): add feature", verify: true });

    assert.equal(await git(repo, ["log", "-1", "--pretty=%s"]), "feat(gate): add feature");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work execute chooses product when product acceptance is missing", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-execute-product");
    await configureExecuteProject(root, repo);
    const issue = await createIssue(root, { title: "Execute needs product", project: "example-project" });

    const result = await workExecute(root, issue.frontmatter.id, { until: "review" });

    assert.match(result, /Next role: `product`/);
    assert.match(result, /Missing accepted product AgentRun/);
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.match(refreshed.body, /Work execute coordinator decision/);
    assert.match(refreshed.body, /Next role: `product`/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work execute chooses developer when developer acceptance is missing", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-execute-developer");
    await configureExecuteProject(root, repo);
    const issue = await createIssue(root, { title: "Execute needs developer", project: "example-project" });
    await acceptRole(root, issue.frontmatter.id, "product");

    const result = await workExecute(root, issue.frontmatter.id, { until: "review" });

    assert.match(result, /Next role: `developer`/);
    assert.match(result, /Missing accepted developer AgentRun/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work execute chooses tester when tester acceptance is missing", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-execute-tester");
    await configureExecuteProject(root, repo);
    const issue = await createIssue(root, { title: "Execute needs tester", project: "example-project" });
    await acceptRole(root, issue.frontmatter.id, "product");
    await acceptRole(root, issue.frontmatter.id, "developer");

    const result = await workExecute(root, issue.frontmatter.id, { until: "review" });

    assert.match(result, /Next role: `tester`/);
    assert.match(result, /Missing accepted tester AgentRun/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work execute reports review-ready when product developer and tester are accepted", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-execute-review");
    await configureExecuteProject(root, repo);
    const issue = await createIssue(root, { title: "Execute review ready", project: "example-project" });
    for (const role of ["product", "developer", "tester"]) {
      await acceptRole(root, issue.frontmatter.id, role);
    }

    const result = await workExecute(root, issue.frontmatter.id, { until: "review" });

    assert.match(result, /Execution state: `review-ready`/);
    assert.match(result, /Next role: `none`/);
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.equal(refreshed.frontmatter.status, "open");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work execute reports delivery review pending when reviewer is configured but missing", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-execute-reviewer");
    await configureExecuteProject(root, repo, true);
    const issue = await createIssue(root, { title: "Execute needs reviewer", project: "example-project" });
    for (const role of ["product", "developer", "tester"]) {
      await acceptRole(root, issue.frontmatter.id, role);
    }

    const result = await workExecute(root, issue.frontmatter.id, { until: "review" });

    assert.match(result, /Execution state: `review`/);
    assert.match(result, /Next role: `reviewer`/);
    assert.match(result, /Delivery review pending/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work execute reports deliver-ready only in progress log when reviewer is accepted", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  try {
    await initGitRepo(repo, "work/issue-execute-deliver");
    await configureExecuteProject(root, repo, true);
    const issue = await createIssue(root, { title: "Execute deliver ready", project: "example-project" });
    for (const role of ["product", "developer", "tester", "reviewer"]) {
      await acceptRole(root, issue.frontmatter.id, role);
    }

    const result = await workExecute(root, issue.frontmatter.id, { until: "review" });

    assert.match(result, /Execution state: `deliver-ready`/);
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.equal(refreshed.frontmatter.status, "open");
    assert.equal(Object.hasOwn(refreshed.frontmatter, "deliver-ready"), false);
    assert.match(refreshed.body, /Execution state: `deliver-ready`/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
  }
});

test("work deliver merges accepted branch, pushes base, and updates issue", async () => {
  const root = await tempRoot();
  const repo = await mkdtemp(join(tmpdir(), "miniteam-repo-"));
  const remote = await mkdtemp(join(tmpdir(), "miniteam-remote-"));
  try {
    await git(remote, ["init", "--bare"]);
    await initGitRepo(repo, "main");
    await git(repo, ["remote", "add", "origin", remote]);
    await git(repo, ["push", "-u", "origin", "main"]);
    await writeFile(join(root, "projects", "example-project.yml"), `key: example-project
repo: ${repo}
remote: origin
default_base_branch: main
verify:
  smoke: node --version
required_acceptance_roles:
  - product
  - developer
  - tester
acceptance_pass_phrase: ACCEPTED
require_acceptance_before_checkpoint: true
require_verification_before_commit: true
`);
    const issue = await createIssue(root, {
      title: "Deliver accepted work",
      project: "example-project",
      branch: "work/issue-deliver"
    });
    await git(repo, ["switch", "-c", "work/issue-deliver"]);
    await writeFile(join(repo, "feature.txt"), "ready\n");
    await git(repo, ["add", "feature.txt"]);
    await git(repo, ["commit", "-m", "feat(deliver): add feature"]);
    const featureCommit = await git(repo, ["rev-parse", "--short", "HEAD"]);

    await assert.rejects(
      workDeliver(root, issue.frontmatter.id, { verify: true, push: true }),
      /requires --business-accepted/
    );

    await assert.rejects(
      workDeliver(root, issue.frontmatter.id, { businessAccepted: true, verify: true, push: true }),
      /Missing accepted roles: product, developer, tester/
    );

    for (const role of ["product", "developer", "tester"]) {
      const run = await createRun(root, issue.frontmatter.id, role);
      await finishRun(root, run.run_id, "completed", `ACCEPTED ${role}: passed.`);
    }

    const result = await workDeliver(root, issue.frontmatter.id, {
      businessAccepted: true,
      verify: true,
      push: true,
      status: "closed"
    });

    assert.match(result, /Delivered/);
    assert.equal(await git(repo, ["branch", "--show-current"]), "main");
    assert.equal(await git(remote, ["rev-parse", "--short", "main"]), featureCommit);
    const refreshed = await findIssue(root, issue.frontmatter.id);
    assert.equal(refreshed.frontmatter.status, "closed");
    assert.match(refreshed.body, /Delivery closure/);
    assert.match(refreshed.body, /Remote push: `origin\/main`/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(repo, { recursive: true, force: true });
    await rm(remote, { recursive: true, force: true });
  }
});
