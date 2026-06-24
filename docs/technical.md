# miniteam Technical Design

## Architecture

The CLI is a Node.js 26 TypeScript application with no external runtime dependencies. Node's built-in TypeScript type stripping runs the `.ts` entrypoint directly.

This repository is the tool repository. Runtime ledger files are stored in a separate ledger repository selected by `--home`, `MINITEAM_HOME`, a parent `.miniteam.yml`, or the default `~/.miniteam-ledger`.

Long-lived runtime state is persisted as files in the ledger repository:

- `issues/`: Markdown issues with YAML frontmatter.
- `projects/`: YAML project adapters.
- `contexts/`: generated bounded context packs.
- `runs/`: JSON AgentRun records.
- `agents/`: shared team rules.

The CLI source repository should not contain live `issues/`, `runs/`, `contexts/`, or project ledger files.

## AgentRun Lifecycle

Agent runs are short-lived:

```text
created
-> context_preparing
-> lease_acquired
-> running
-> waiting_user / waiting_tool / waiting_dependency
-> checkpointing
-> completed / blocked / failed / cancelled / expired
```

The CLI does not host the model. It prepares inputs, records lifecycle state, and persists outputs. Codex or another runner performs the actual reasoning and implementation.

## Context Strategy

`mt context build <id>` writes a context pack containing:

- Current issue frontmatter and body.
- Recent progress log.
- Target project snapshot.
- Configured project rules from `read_first`.
- Output contract for the next agent run.

The pack has a character budget and trims content before it becomes a long-history dump.

## Cross-computer Strategy

- `mt sync` runs `git pull --rebase` and `git push` in the ledger repo.
- Business code remains in its own repository and branch.
- `mt work resume <id>` tells the user which repo, branch, and commands to use.
- `mt work checkpoint <id>` records status and can commit/push when explicitly requested.

## Safety Controls

- Commit requires `--message`.
- Push requires `--push`.
- Commit message validation rejects AI/tool attribution and vague non-conventional subjects.
- `mt work start` refuses dirty target repos unless `--allow-dirty` is provided.
