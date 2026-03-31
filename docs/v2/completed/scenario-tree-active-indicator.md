# Scenario Tree Active Indicator

## Goal
- Replace the current scenario dot in the scenario tree with a chevron marker that does not compete with save-status dots.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-scenario-tree-active-indicator.md`
- `docs/v2/designs/2026-03-29-v2-scenario-save-state-visibility.md`

## Workspace
- Branch: feat/v2-scenario-tree-active-indicator
- Base: main
- Isolation: required

## Baseline
- Command: `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
- Expected: existing scenario tree interaction tests pass before the indicator swap.

## Tasks
### Task 1: Replace the active dot with a distinct current-row marker
- Goal: swap the active row dot for a chevron marker and expose a minimal current-row semantic hook.
- Files: `frontend/src/features/scenario/components/scenario-tree.tsx`, `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Verification: the active row exposes a chevron marker and current-row semantics while save-status dots stay unchanged.
- [x] Step 1

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - manual `/flow` sidebar smoke check
- Last verification summary:
  - `2026-03-30`: `scenario-tree` targeted Vitest passed (`1` file, `9` tests).
  - `2026-03-30`: `npm run build` passed.
- Evidence:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
- Open issues:
  - Manual `/flow` sidebar confirmation was not run.
  - The existing Vite chunk size warning still appears during build.
- Ready for finish: yes

## Notes
- The key decision is to keep save-state meaning on the dot and move current-row meaning to a different shape.
