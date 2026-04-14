# SQLite WAL Mode

## Goal
- scenario repository SQLite 연결을 WAL journal mode로 초기화하고, 새 repository가 실제로 `journal_mode=wal`인지 regression test로 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-sqlite-wal-mode.md`
- `internal/scenario/repository.go`
- `internal/scenario/repository_test.go`

## Workspace
- Branch: feat/v3-sqlite-wal-mode
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: scenario repository open path에서 SQLite `journal_mode=WAL`을 보장하고, file-backed repository가 실제로 `wal`로 열리는지 regression test를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `internal/scenario/repository.go`
  - `internal/scenario/repository_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-14-v3-sqlite-wal-mode.md`
  - `app.go`
  - `internal/scenario/repository.go`
- Checks:
  - go test ./internal/scenario -count=1
  - go test ./internal/engine -run 'TestExecuteAnswer|TestAnswer' -count=1
  - manual: 앱 재시작 후 scenarios.db에 대해 PRAGMA journal_mode를 조회했을 때 wal인지 확인
- Parallel-safe: no

## Notes
- scope는 app scenario repository에 한정한다.
- 기존 DB 파일이 이미 `delete` 모드여도 새 open path에서 WAL로 전환되는 동작을 기대한다.
