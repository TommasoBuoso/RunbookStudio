## Workspace

- `src/` — Svelte frontend
- `publisher/` — Rust crate `runbook-publisher`
- `recorder/` — Rust crate `runbook-recorder`
- `src-tauri/` — Tauri desktop host
- `tests/ui/` — Playwright UI specs

## Agent skills

- **Issue tracker**: Issues and specs live in GitHub Issues. See `docs/agents/issue-tracker.md`.
- **Triage labels**: Use the five default triage labels. See `docs/agents/triage-labels.md`.
- **Domain docs**: Single-context root glossary and shared ADRs. See `docs/agents/domain.md`.
- **Coding standards**: Code review judgement calls and repo conventions. See `CODING_STANDARDS.md`.

## Verify

- Inner loop: run `bun run verify:changed` for fast lane-scoped checks (falls back to full verification when shared files change or `main` is unavailable). For targeted UI specs, run `bun run build` once, then `./node_modules/.bin/playwright test tests/ui/<spec>` (or `-g "<test name>"`).
- Parallel worktrees: set `PLAYWRIGHT_PORT` and `CARGO_TARGET_DIR` per worktree to isolate port 1420, Cargo locks, and target directories.
- Before done: `bun run verify` (`lint:comments` + `test:unit` + `lint:rust` + `build` + `build:examples` + `test:ui` + `cargo test --locked --workspace`).
- Editing the same spec more than five times without a green run means guessing, not verifying.

Every issue ends with a `Verify:` line naming the command that proves it done.
