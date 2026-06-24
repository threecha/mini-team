# miniteam CLI

`miniteam` is a personal AI engineering-team CLI. It uses a separate private Git repository as an append-only issue book for work across multiple code projects.

The first version intentionally avoids a daemon, RPC server, message queue, vector database, or web UI. Every agent execution is a short-lived `AgentRun` with a bounded context pack and a persisted checkpoint.

## Quick Start

```bash
npm link
git clone git@github.com:threecha/miniteam-ledger.git ~/.miniteam-ledger
mt init --home ~/.miniteam-ledger
mt issue create --title "Fix production progress validation" --project facos-apis
mt context build ISSUE-20260624-213000
mt run create ISSUE-20260624-213000 --role coordinator
mt work resume ISSUE-20260624-213000
```

## Core Workflow

1. Install this CLI from the tool repository.
2. Keep your task ledger in a separate Git repository.
3. Create or append a Markdown issue in that ledger.
4. Build a context pack for the current minimal verifiable task.
5. Start short-lived agent runs and append checkpoints.
6. Commit work in the target project branch when a minimal task is done.
7. Sync the ledger through GitHub so another computer can resume.

## Safety Defaults

- `mt sync` only syncs the ledger repository.
- `mt work checkpoint` commits only when `--message` is provided.
- `mt work checkpoint` pushes only when `--push` is provided.
- Commit messages are rejected if they contain AI/tool attribution.
- Main branches are not pushed or released by this tool.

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

## facos-apis

`mt init --home <ledger-repo>` writes a starter `projects/facos-apis.yml` into the ledger repository. Edit its `repo` path on each computer if your checkout path differs.
