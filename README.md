# miniteam CLI

`miniteam` is a personal AI engineering-team CLI. It uses a separate private Git repository as an append-only issue book for work across multiple code projects.

The first version intentionally avoids a daemon, RPC server, message queue, vector database, or web UI. Every agent execution is a short-lived `AgentRun` with a bounded context pack and a persisted checkpoint.

## Quick Start

```bash
npm link
git clone git@github.com:<you>/miniteam-ledger.git ~/.miniteam-ledger
mt init --home ~/.miniteam-ledger
mt issue create --title "Fix login validation" --project example-project
mt context build ISSUE-20260624-213000
mt run create ISSUE-20260624-213000 --role coordinator
OPENAI_API_KEY=... mt run exec ISSUE-20260624-213000 --role developer
mt work resume ISSUE-20260624-213000
mt work deliver ISSUE-20260624-213000 --business-accepted --verify --push --status closed
```

## Core Workflow

1. Install this CLI from the tool repository.
2. Keep your task ledger in a separate Git repository.
3. Create or append a Markdown issue in that ledger.
4. Build a context pack for the current minimal verifiable task.
5. Start short-lived agent runs, optionally execute a model run with `mt run exec`, and append checkpoints.
6. Commit work in the target project branch when a minimal task is done.
7. After product, developer, tester, and business acceptance pass, run `mt work deliver` to merge the accepted branch into the target base branch.
8. After the accepted change is merged, push the updated target branch to its remote and record the remote state in the issue.
9. Sync the ledger through GitHub so another computer can resume.

## Safety Defaults

- `mt sync` only syncs the ledger repository.
- `mt work checkpoint` commits only when `--message` is provided.
- `mt work checkpoint` pushes only when `--push` is provided.
- `mt work checkpoint` runs project verification only when `--verify` is provided.
- Projects can require product, developer, and tester agent acceptance before `mt work checkpoint` may commit or push.
- Projects can require `--verify` before `mt work checkpoint` may commit or push.
- Commit messages are rejected if they contain AI/tool attribution.
- Main branches are pushed only as an explicit post-merge delivery step after acceptance, never as an implicit side effect.
- Business acceptance starts the merge flow, but it does not bypass protected-branch, verification, or explicit push rules.
- `mt work deliver` requires `--business-accepted` and preserves the verification and agent acceptance gates before merging.

## Ledger Location

This repository is only the CLI/tool repository. Runtime ledger data belongs in a separate repository.

Resolution order:

1. `--home <path>`
2. `MINITEAM_HOME`
3. nearest parent containing `.miniteam.yml`
4. `~/.miniteam-ledger`

Examples:

```bash
mt --home ~/Documents/miniteam-ledger issue status
MINITEAM_HOME=~/Documents/miniteam-ledger mt sync
```

## Directories

```text
issues/
  epics/
  open/
  in-progress/
  blocked/
  review/
  closed/
projects/
runs/
contexts/
agents/
templates/
```

## Project Config

`mt init --home <ledger-repo>` writes a starter `projects/example-project.yml` into the ledger repository. Rename it and edit its `repo` path for each code project you want to manage.

The starter config enables the default submission gate:

```yaml
required_acceptance_roles:
  - product
  - developer
  - tester
acceptance_pass_phrase: ACCEPTED
require_acceptance_before_checkpoint: true
require_verification_before_commit: true
```

With that policy enabled, each role needs a completed `AgentRun` whose summary includes `ACCEPTED` before a checkpoint can commit or push.
