# miniteam CLI

`miniteam` is a personal AI engineering-team ledger. It uses a private Git repository as an append-only issue book for work across multiple code projects.

The first version intentionally avoids a daemon, RPC server, message queue, vector database, or web UI. Every agent execution is a short-lived `AgentRun` with a bounded context pack and a persisted checkpoint.

## Quick Start

```bash
npm link
mt init
mt issue create --title "Fix production progress validation" --project facos-apis
mt context build ISSUE-20260624-213000
mt run create ISSUE-20260624-213000 --role coordinator
mt work resume ISSUE-20260624-213000
```

## Core Workflow

1. Create or append a Markdown issue in this ledger.
2. Build a context pack for the current minimal verifiable task.
3. Start short-lived agent runs and append checkpoints.
4. Commit work in the target project branch when a minimal task is done.
5. Sync this ledger through GitHub so another computer can resume.

## Safety Defaults

- `mt sync` only syncs the ledger repository.
- `mt work checkpoint` commits only when `--message` is provided.
- `mt work checkpoint` pushes only when `--push` is provided.
- Commit messages are rejected if they contain AI/tool attribution.
- Main branches are not pushed or released by this tool.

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

`mt init` writes a starter `projects/facos-apis.yml`. Edit its `repo` path on each computer if your checkout path differs.
