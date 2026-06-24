# Development and Submission Policy

## Task Flow

1. Product agent writes scope, acceptance criteria, edge cases, and exclusions.
2. Developer agent implements the smallest verifiable change.
3. Tester agent verifies acceptance criteria, regression coverage, and risks.
4. Only after all three runs are accepted may the issue be checkpointed with a commit or push.

## Acceptance

Each required agent must have a completed run for the issue. The run summary must include the configured pass phrase, `ACCEPTED` by default.

Suggested summaries:

- `ACCEPTED product: scope and acceptance criteria are complete.`
- `ACCEPTED developer: implementation is complete and locally verified.`
- `ACCEPTED tester: acceptance and regression checks passed.`

## Code Standard

- Prefer existing project patterns over new abstractions.
- Keep edits narrow and reviewable.
- Use structured parsers and APIs instead of ad hoc text manipulation where practical.
- Add focused tests for changed behavior.
- Record the exact verification command and outcome.

## Commit Standard

Use `mt work checkpoint` as the code submission gate:

```bash
mt work checkpoint ISSUE-... --verify --message "feat(scope): summary"
```

Commit subjects must follow lightweight Conventional Commit style. Commit messages must not include AI/tool attribution.
