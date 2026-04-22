# Bun SQLite Repository

## Goal
- scenario repository를 Bun SQLite 기반으로 전환하고, 기존 DB 파일/pragma/schema/CRUD 계약이 유지되는지 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-22-v3-bun-sqlite-repository.md`
- `docs/v3/designs/2026-04-14-v3-sqlite-wal-mode.md`
- https://bun.uptrace.dev/
- https://bun.uptrace.dev/guide/golang-orm.html

## Workspace
- Branch: feat/v3-bun-sqlite-repository
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `internal/scenario` repository를 Bun SQLite 기반으로 전환하고 기존 CRUD/pragma behavior를 유지한다.
- Depends on:
  - none
- Write Scope:
  - `internal/scenario/repository.go`
  - `internal/scenario/repository_test.go`
  - `go.mod`
  - `go.sum`
- Read Context:
  - `app.go`
  - `internal/scenario/model.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
  - `docs/v3/designs/2026-04-22-v3-bun-sqlite-repository.md`
  - `docs/v3/designs/2026-04-14-v3-sqlite-wal-mode.md`
- Checks:
  - `go test ./internal/scenario -count=1`
  - `go test ./internal/engine -count=1`
  - `go test ./... -count=1`
- Parallel-safe: no

## Notes
- Bun 공식 SQLite 예시는 `sql.Open(sqliteshim.ShimName, ...)`로 `*sql.DB`를 열고 `bun.NewDB(sqldb, sqlitedialect.New())`로 감싼다.
- 기존 호출자는 `scenario.Repository` public methods만 사용하므로 repository 내부에서 `*bun.DB`를 소유하는 변경으로 제한한다.
- PR: https://github.com/kyh0703/tele-flow/pull/122
