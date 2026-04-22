# Bun SQLite Save No Rows

## Goal
- Bun SQLite 전환 후 scenario 저장에서 raw `sql: no rows in result set`가 노출되는 회귀를 막는다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-22-v3-bun-sqlite-save-no-rows.md`
- `docs/v3/designs/2026-04-22-v3-bun-sqlite-repository.md`
- `internal/scenario/repository.go`
- `internal/scenario/repository_test.go`

## Workspace
- Branch: fix/v3-bun-sqlite-save-no-rows
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: scenario repository mutation paths를 명시적인 non-returning SQL execution + rows affected check로 고정하고 save no-row regression test를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `internal/scenario/repository.go`
  - `internal/scenario/repository_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-22-v3-bun-sqlite-save-no-rows.md`
  - `docs/v3/designs/2026-04-22-v3-bun-sqlite-repository.md`
- Checks:
  - `go test ./internal/scenario -count=1`
  - `go test ./... -count=1`
  - `npm --prefix frontend run build`
  - `wails build -dryrun`
- Parallel-safe: no

## Notes
- 이 bugfix는 Bun SQLite migration을 유지한다.
- frontend route/session cleanup은 repository mutation fix 뒤에도 동일 증상이 재현될 때 별도 bug로 분리한다.
