## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root glossary and shared ADRs. See `docs/agents/domain.md`.

## Verify

- Inner loop: `bun run build` once, then `./node_modules/.bin/playwright test tests/ui/<spec>` (or `-g "<test name>"`). Set `PLAYWRIGHT_PORT` in parallel worktrees to avoid port 1420 collisions.
- Before done: `bun run verify` (`test:unit` + `lint:rust` + `test:ui` + `cargo test --locked --workspace`).
- Editing the same spec more than five times without a green run means guessing, not verifying.

Every issue ends with a `Verify:` line naming the command that proves it done.
