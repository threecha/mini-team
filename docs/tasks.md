# Implementation Task Breakdown

## Completed In V1

- TypeScript CLI scaffold with `mt` command.
- Ledger initialization with default directories and `facos-apis` project config.
- Markdown + YAML frontmatter parser and writer.
- Issue create, append, status, move, and close.
- Epic create and split.
- Git sync wrapper.
- Context pack generation.
- AgentRun creation and lease acquisition.
- Work start, resume, and checkpoint.
- Commit message policy checks.
- Minimal Node test suite.
- Tool repository and ledger repository are separated through `--home`, `MINITEAM_HOME`, and the default `~/.miniteam-ledger`.

## Suggested Next Tasks

- Add `mt issue show <id>`.
- Add `mt run complete <run-id>` and `mt run fail <run-id>`.
- Add conflict-aware append handling for simultaneous edits.
- Add config for multiple local repo paths per project.
- Add shell completions.
- Add a TUI summary view after the CLI stabilizes.
