# Coding Standards

Judgement calls for implementation and code review. Mechanical checks live in the linters and `bun run verify`.

## Domain Types and Shared Helpers

- Model domain concepts (coordinates, IDs, states, bounds) with dedicated types so invalid values are unrepresentable at call sites.
- Extract shared geometry, history, and overlay logic into a single helper module and reuse it across features.

## Single Source of Truth for UI Actions

- Wire keyboard shortcut resolvers, toolbar buttons, and menu handlers to the same action definitions and enablement predicates so behaviour stays in lockstep.
- Derive shortcut hints and disabled states from those shared definitions.

## Complete Lifecycle Tests

- Pair every change to persistence, catalog publishing, or artifact formats with tests covering the full lifecycle: creation, migration, cleanup, and withdrawal or rollback.
- Assert recovery from interrupted writes and rejection of unexpected or partially written state.

## Backward Compatibility and ADR Invariants

- Preserve invariants recorded in `docs/adr/` when evolving formats, storage paths, or publishing flows (for example, `docs/adr/0003-journal-locale-e-integrita-catalogo.md` local journal resumption and prior-version `reader.js`/`reader.css` recognition).
- Keep serialized formats, hashes, and on-disk layouts readable by prior-version migrations, or update the governing ADR alongside the change.
