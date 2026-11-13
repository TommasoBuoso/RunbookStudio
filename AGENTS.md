## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root glossary and shared ADRs. See `docs/agents/domain.md`.

## Verify

- Inner loop: `bun run build` once, then `./node_modules/.bin/playwright test tests/ui/<spec>` (or `-g "<test name>"`). The config starts `bun run preview` itself, so a single spec skips the rebuild.
- Before done: `bun run test:ui` (build + cargo examples + playwright on Edge) and `cargo test --locked --workspace`.
- Editing the same spec more than five times without a green run means guessing, not verifying.

Every issue ends with a `Verify:` line naming the command that proves it done.
