# miniteam Development Rules

## Development Standard

- Work in the smallest independently verifiable task that delivers observable behavior.
- Read `README.md`, `docs/product.md`, `docs/technical.md`, and the target code before editing.
- Keep changes scoped to the issue. Do not mix refactors, formatting churn, or unrelated cleanup into feature/fix work.
- Add or update tests whenever behavior changes. For shared behavior, cover both the normal path and the failure path.
- Record verification commands and residual risks in the issue before moving it to review or closed.

## Required Agent Split

Every implementation issue must be split across separate agents:

- `product`: defines scope, user value, acceptance criteria, edge cases, and out-of-scope items.
- `developer`: implements the minimal change, explains key decisions, and records changed files.
- `tester`: validates acceptance criteria, regression coverage, and residual risks.

Each role must complete its own `AgentRun`. A role is accepted only when the run status is `completed` and the run summary includes the configured pass phrase, defaulting to `ACCEPTED`.

## Commit Standard

- Commit through `mt work checkpoint <issue-id> --verify --message "type(scope): summary"`.
- Use lightweight Conventional Commit subjects: `feat`, `fix`, `refactor`, `test`, `chore`, `docs`, `build`, `ci`, `perf`, or `style`.
- Do not include AI/tool attribution in commit messages, PR text, code comments, or generated artifacts.
- Do not commit or push from protected branches: `main`, `master`, `trunk`, or the configured project base branch.
- Do not commit until product, developer, and tester acceptance runs have passed.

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
