# miniteam Agent Rules

## Normative Project Sources

- `README.md`, `docs/product.md`, and `docs/technical.md` are normative for this repository.
- All implementation, tests, documentation, issue handling, and checkpoint work must preserve the product and technical constraints described in those documents.
- If this file and the product or technical docs appear to be in tension, follow the stricter constraint that best preserves the documented architecture unless the current issue explicitly updates the product or technical design.
- Do not rely on chat memory as the source of truth for repository policy. Re-read the normative docs when a task touches project scope, architecture, workflow, safety defaults, or agent behavior.

## Architecture Guardrails

- Keep the `miniteam` repository as the CLI/tool source repository only. Do not add runtime ledger directories such as `issues/`, `runs/`, `contexts/`, `projects/`, `agents/`, `templates/`, or `.miniteam.yml` to this repository unless the product and technical docs are intentionally changed first.
- Runtime ledger data belongs in a separate Git repository. The `miniteam` codebase may be managed as a project inside that ledger through project metadata, but the ledger must not be embedded in this tool repository by default.
- Preserve the first-version architecture: local CLI plus Git ledger, short-lived `AgentRun` records, bounded context packs, and target-project Git branches for code delivery.
- Do not introduce a daemon, RPC server, message queue, vector database, web UI, online agent runtime, automatic local patch executor, or GitHub Issues synchronization unless the issue is explicitly scoped to update the product and technical design.
- Preserve safety defaults: no automatic protected-branch commits or pushes outside the accepted merge flow, no automatic release, no commit without an explicit message, no push without an explicit delivery step, and no verification run unless explicitly requested or required by project policy.
- Keep multi-project management based on ledger project configuration and issue metadata rather than ledger branches.
- After product, developer, tester, and business acceptance pass, start the target project's main-branch merge flow. This is an explicit delivery step, not permission to bypass protected branches, verification records, or user confirmation.

## Development Standard

- Work in the smallest independently verifiable task that delivers observable behavior.
- Read `README.md`, `docs/product.md`, `docs/technical.md`, and the target code before editing.
- Keep changes scoped to the issue. Do not mix refactors, formatting churn, or unrelated cleanup into feature/fix work.
- Add or update tests whenever behavior changes. For shared behavior, cover both the normal path and the failure path.
- Record verification commands and residual risks in the issue before moving it to review or closed.
- For documentation-only changes, still verify that the edited documents are consistent with the normative product and technical docs.

## Required Agent Split

Every implementation issue must be split across separate agents:

- `product`: defines scope, user value, acceptance criteria, edge cases, and out-of-scope items.
- `developer`: implements the minimal change, explains key decisions, and records changed files.
- `tester`: validates acceptance criteria, regression coverage, and residual risks.

Each role must complete its own `AgentRun`. A role is accepted only when the run status is `completed` and the run summary includes the configured pass phrase, defaulting to `ACCEPTED`.

The split is not ceremonial. The `product` role must translate the product and technical docs into issue-specific scope and acceptance criteria. The `developer` role must implement only that scoped change. The `tester` role must verify both the issue acceptance criteria and continued alignment with the documented architecture.

## Commit Standard

- Commit through `mt work checkpoint <issue-id> --verify --message "type(scope): summary"`.
- Use lightweight Conventional Commit subjects: `feat`, `fix`, `refactor`, `test`, `chore`, `docs`, `build`, `ci`, `perf`, or `style`.
- Do not include AI/tool attribution in commit messages, PR text, code comments, or generated artifacts.
- Do not commit or push from protected branches: `main`, `master`, `trunk`, or the configured project base branch.
- Do not commit until product, developer, and tester acceptance runs have passed.

## Main-Branch Merge Flow

- Treat business acceptance as the trigger to start main-branch delivery closure for the target project.
- Before merging, confirm the issue records the accepted scope, delivery commit, verification results, and residual risks.
- Prefer an explicit project-approved merge path such as a fast-forward merge or pull request. Do not auto-merge or auto-release from acceptance alone.
- Use `mt work deliver` for the built-in fast-forward delivery path when project policy allows local merge.
- After merge, push the updated target branch to its remote as part of delivery closure.
- After merge and push, append the resulting main-branch commit, remote branch status, or PR reference back to the issue.

## Acceptance Gate

Project configs should set:

```yaml
required_acceptance_roles:
  - product
  - developer
  - tester
acceptance_pass_phrase: ACCEPTED
require_acceptance_before_checkpoint: true
require_verification_before_commit: true
```

With this policy enabled, `mt work checkpoint` rejects commits and pushes until all required roles have accepted the issue and `--verify` has run.

## Skills And Repository Rules

- Repository-specific policy belongs in `AGENTS.md` and the normative docs, because they travel with the code and are visible to every agent working in this repository.
- Create a skill only for reusable behavior that should apply across repositories or tools. Do not use a personal skill as the only place where `miniteam` repository rules are defined.
