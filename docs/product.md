# miniteam Product Document

## Positioning

`miniteam` is a personal AI engineering-team CLI. It uses a private GitHub repository as a shared ledger for issues, checkpoints, and short-lived agent runs across multiple code projects.

The first version is optimized for one developer moving between computers. It keeps task state in this ledger and code state in each target project branch.

## Product Capabilities

- Markdown issue ledger with append-only progress logs.
- Multi-project config under `projects/`.
- Epic-to-issue decomposition for large tasks.
- Bounded context packs that avoid relying on chat history.
- Short-lived `AgentRun` records for coordinator, development, test, and review work.
- Cross-computer resume through GitHub sync and target-repo branches.
- Commit policy checks that reject AI/tool attribution.

## Primary User Flow

1. Create an issue or epic in the ledger.
2. Build a context pack for the current minimal verifiable task.
3. Run a short-lived agent in Codex using that context pack.
4. Append progress and checkpoints to the issue.
5. Commit and optionally push a target-project task branch.
6. Sync the ledger and resume from another computer when needed.

## Non-goals For V1

- No web dashboard.
- No RPC or daemon.
- No message queue.
- No vector database.
- No automatic push to main branches.
- No release or publish automation.
