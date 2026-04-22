---
feature: bun-sqlite-repository
status: plan_ready
created_at: 2026-04-22T10:34:54+09:00
---

# Bun SQLite Repository

## Goal

- 현재 `database/sql` + `modernc.org/sqlite` 직접 SQL로 구현된 scenario repository를 Bun SQLite 조합으로 전환하되, 앱 DB 위치, WAL 관련 SQLite 설정, 기존 CRUD 동작, regression test 계약을 유지한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-14-v3-sqlite-wal-mode.md`
- Existing system facts:
  - 앱 DB 경로는 `app.go`에서 `os.UserConfigDir()/sipflow/scenarios.db`로 계산하고 `scenario.NewRepository(dbPath)`에 전달한다.
  - 현재 repository 구현은 `internal/scenario/repository.go`에서 `database/sql`과 `modernc.org/sqlite` driver를 직접 사용한다.
  - 현재 DSN은 `foreign_keys(1)`, `journal_mode(WAL)`, `synchronous(NORMAL)`, `busy_timeout(5000)` pragma를 포함한다.
  - 현재 schema는 `projects`와 `scenarios` 테이블을 `CREATE TABLE IF NOT EXISTS`로 생성하고 default project를 `INSERT OR IGNORE`로 seed한다.
  - Bun 공식 문서는 Bun이 `database/sql` 위에서 동작하고 SQLite 연결은 `github.com/uptrace/bun/driver/sqliteshim` + `github.com/uptrace/bun/dialect/sqlitedialect`를 사용한다고 설명한다.
- User brief:
  - `우리 지금 sqllite어떻게 쓰고있어? https://bun.uptrace.dev/ 이걸로 바꾸고 싶거든 지금 쓰고 있는거 확인해주고 변경해줘`

## Plan Handoff
### Scope for Planning
- 현재 SQLite 사용 현황을 코드 기준으로 확인하고 사용자에게 요약할 수 있게 한다.
- `internal/scenario/repository.go`를 Bun 기반 repository로 전환한다.
- 기존 file-backed SQLite DSN/pragma 계약과 schema initialization 계약을 유지한다.
- 기존 scenario repository 테스트가 Bun 전환 후에도 같은 behavior를 검증하게 유지하거나 필요한 부분만 갱신한다.
- `go.mod`/`go.sum`에 Bun SQLite 의존성을 반영한다.

### Success Criteria
- `scenario.NewRepository(dbPath)`가 Bun SQLite connection을 생성하고 기존 앱 DB 파일 경로를 계속 사용한다.
- CRUD 메서드의 public API와 error behavior가 기존 호출자 관점에서 유지된다.
- repository initialization 직후 `journal_mode=wal`, `synchronous=NORMAL`, `busy_timeout=5000` 검증이 계속 통과한다.
- `go test ./internal/scenario -count=1`이 통과한다.
- `go test ./internal/engine -count=1`이 통과한다.

### Non-Goals
- 앱 DB 파일 위치 변경
- DB schema migration framework 도입
- schema shape 변경 또는 데이터 migration
- PostgreSQL/MySQL 등 다른 database 전환
- frontend behavior 변경

### Open Questions
- 없음. Bun SQLite 전환은 repository 내부 구현 변경으로 닫힌다.

### Suggested Validation
- `go test ./internal/scenario -count=1`
- `go test ./internal/engine -count=1`
- `go test ./... -count=1`

### Parallelization Hints
- Candidate write boundaries:
  - single backend slice: `internal/scenario/repository.go`, `internal/scenario/repository_test.go`, `go.mod`, `go.sum`
- Shared files to avoid touching in parallel:
  - `go.mod`
  - `go.sum`
  - `internal/scenario/repository.go`
- Likely sequential dependencies:
  - 먼저 Bun SQLite connection과 schema initialization을 구현한 뒤, 기존 tests와 pragma tests를 맞춘다.
