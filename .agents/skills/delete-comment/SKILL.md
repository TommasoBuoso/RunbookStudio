---
name: delete-comment
description: Audit, categorize, and delete code comments in this repository, moving real decisions to docs/adr/, filing GitHub issues for excuses, and tightening the comment-lint ratchet.
---

# Delete Comment

Audit every comment in scope, dispose of each one cleanly, and tighten the comment-lint ratchet so comments never grow back.

## Steps

1. **List comments in scope.** Run `bun run lint:comments -- --list` to see every remaining comment across the codebase (or filter to the files/section requested).
2. **Read every comment in context and categorize it.** Inspect surrounding code and classify each comment into exactly one category:
   - **Tautology**: restates what is already visible from the code.
   - **Stale**: describes behavior, constraints, or code that no longer exists.
   - **Excuse**: justifies a hack, shortcut, TOCTOU gap, or compiler/linter suppression (`@ts-ignore`, `svelte-ignore`, `shortcut:`).
   - **Decision Record**: explains a hard-to-reverse, non-obvious architectural, security, or platform trade-off.
   Done when every comment in scope has a single category.
3. **Execute the action for each category.**
   - **Tautology / Stale**: delete the comment.
   - **Excuse**: file a GitHub issue following `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `GLOSSARY.md`, and the `Verify:` requirement in `AGENTS.md`. Delete the comment. If removing a compiler directive breaks the build before the filed issue is fixed, retain it in `scripts/comment-baseline.json` until that issue is resolved.
   - **Decision Record**: move the decision into a concise ADR in `docs/adr/` (sequential `NNNN-slug.md`, Italian vocabulary matching `GLOSSARY.md`, updating an existing ADR if the topic already belongs there), then delete the comment.
   Done when every categorized comment has been deleted or explicitly retained with a linked issue.
4. **Tighten the ratchet.** Run `bun run lint:comments -- --update-baseline` to lower `scripts/comment-baseline.json` to the new exact counts.
5. **Verify.** Run `bun run verify` (which runs `lint:comments`, `test:unit`, `lint:rust`, `test:ui`, and `cargo test --locked --workspace`). Confirm `git diff -- Cargo.lock bun.lock` is empty.
6. **Report.** Summarize counts by category, ADRs created or updated, GitHub issues filed, remaining ratchet baseline entries, and total comment lines shed.
