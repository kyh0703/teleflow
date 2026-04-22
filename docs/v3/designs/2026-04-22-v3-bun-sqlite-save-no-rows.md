---
feature: bun-sqlite-save-no-rows
status: plan_ready
created_at: 2026-04-22T13:48:12+09:00
---

# Bun SQLite Save No Rows

## Goal

Fix scenario save failures that surface `sql: no rows in result set` after the Bun SQLite repository switch.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-22-v3-bun-sqlite-repository.md`
- Existing system facts:
  - `internal/scenario/repository.go` now uses Bun with `sqliteshim`.
  - `SaveScenario` currently uses `NewUpdate().Model((*scenarioRecord)(nil)).Exec(...)`.
  - The pre-Bun repository used raw SQL `Exec` followed by explicit `RowsAffected` checks.
- Bug brief:
  - User reports `Failed to save scenario: sql: no rows in result set` after the Bun SQLite switch.
- Reproduction:
  - Save a scenario through the app after the Bun repository switch.
  - Repository-level missing-row and update paths should be covered in tests.
- Expected vs Actual:
  - Expected: saving an existing scenario succeeds, and missing scenario IDs produce an intentional repository not-found result rather than a raw Bun scan/no-row failure.
  - Actual: save can surface raw `sql: no rows in result set`.
- Suspected Cause:
  - Bun update/delete execution can surface no-row behavior differently from the previous raw SQL path.
  - Save/update/delete should use explicit `Exec` + `RowsAffected` semantics where no returned row is expected.
- Regression Risk:
  - Medium. Scenario persistence is shared by editor save, scenario rename/delete, and execution tests.

## Plan Handoff
### Scope for Planning
- Restore explicit no-returning update/delete behavior for scenario repository mutation paths.
- Add regression coverage around missing-row save behavior and successful save behavior.
- Keep the change in `internal/scenario` unless validation shows a frontend route/session issue is required.

### Success Criteria
- Existing scenario save succeeds under Bun SQLite.
- Missing scenario save is handled by explicit rows-affected logic, not raw Bun no-row scan behavior.
- `go test ./internal/scenario -count=1` passes.
- Broader `go test ./... -count=1` passes.

### Non-Goals
- Do not undo the Bun SQLite migration.
- Do not add config directory migration in this bug.
- Do not change scenario editor navigation behavior unless repository tests prove the frontend is the failing layer.

### Open Questions
- None for the first fix slice.

### Suggested Validation
- `go test ./internal/scenario -count=1`
- `go test ./... -count=1`
- `npm --prefix frontend run build`
- `wails build -dryrun`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/scenario/repository.go`
  - `internal/scenario/repository_test.go`
- Shared files to avoid touching in parallel:
  - `internal/scenario/repository.go`
- Likely sequential dependencies:
  - Update repository mutation semantics before adding or adjusting regression tests.
