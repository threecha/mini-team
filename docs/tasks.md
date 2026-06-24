# Implementation Task Breakdown

## Completed In V1

- TypeScript CLI scaffold with `mt` command.
- Ledger initialization with default directories and an `example-project` starter config.
- Markdown + YAML frontmatter parser and writer.
- Issue create, append, status, move, and close.
- Epic create and split.
- Epic summary for child issue progress.
- Git sync wrapper.
- Context pack generation.
- AgentRun creation and lease acquisition.
- API-backed model execution with `mt run exec`.
- Manual run completion/failure/blocking commands.
- Work start, resume, and checkpoint.
- Optional project verification during checkpoint.
- Commit message policy checks.
- Project filtering for `mt issue status --project`.
- Minimal Node test suite.
- Tool repository and ledger repository are separated through `--home`, `MINITEAM_HOME`, and the default `~/.miniteam-ledger`.

## Known Gaps

- `mt run exec` calls the model and records output, but does not yet expose local file editing, shell, or patch tools to the model.
- Model-generated patch application needs a reviewable flow: propose patch, user or policy approval, apply, verify, checkpoint.
- AgentRun state transitions are persisted for create/exec/complete/fail/block, but there is no timeout/expiry sweeper yet.
- Epic planning is still explicit and user-provided; there is no automated discovery-to-child-issue planner yet.
- Commit assistance validates messages but does not generate commit messages from diff and recent git log yet.
- Concurrent append conflict handling still relies on Git conflict resolution.

## Suggested Next Tasks

- Add `mt issue show <id>`.
- Add safe model patch proposal and application workflow.
- Add `mt epic plan <id>` backed by model execution.
- Add `mt commit suggest <issue-id>` using diff and recent git log.
- Add run expiry cleanup for stale leases.
- Add conflict-aware append handling for simultaneous edits.
- Add config for multiple local repo paths per project.
- Add shell completions.
- Add a TUI summary view after the CLI stabilizes.
