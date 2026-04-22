---
feature: sqlite-wal-mode
status: plan_ready
created_at: 2026-04-14T18:20:00+09:00
---

# SQLite WAL Mode

## Goal

- scenario repository SQLite 연결이 기본 `DELETE` 저널 모드가 아니라 `WAL` 저널 모드로 초기화되게 바꾸고, 새 repository가 실제로 `journal_mode=wal`로 열리는지 regression test로 고정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `internal/scenario/repository.go`의 `NewRepository`는 현재 `file:%s?_pragma=foreign_keys(1)` DSN만 사용해 `journal_mode`를 지정하지 않는다.
  - 실제 앱 DB 경로는 `app.go` 기준 `os.UserConfigDir()/teleflow/scenarios.db`다.
  - 2026-04-14 기준 실제 로컬 DB `~/.config/teleflow/scenarios.db`에 `PRAGMA journal_mode;`를 조회하면 `delete`가 반환됐다.
  - `modernc.org/sqlite` driver source는 DSN `_pragma=journal_mode(WAL)` 패턴을 지원한다.
  - `internal/scenario/repository_test.go`에는 repository initialization regression을 추가할 수 있는 테스트 스위트가 이미 있다.
- User brief:
  - `wan 모드로 구성하게 해줘`
  - 직전 맥락상 SQLite `WAL` 모드 요청으로 해석한다.

## Plan Handoff
### Scope for Planning
- scenario repository SQLite DSN 또는 초기화 경로에서 `journal_mode=WAL`을 보장하도록 변경한다.
- regression test를 추가해 새 repository 초기화 직후 `PRAGMA journal_mode`가 `wal`인지 확인한다.
- 기존 CRUD repository 테스트가 계속 통과하는지 함께 검증한다.

### Success Criteria
- 앱이 새로 여는 scenario SQLite connection이 `journal_mode=wal`로 초기화된다.
- automated test가 새 repository file에서 `PRAGMA journal_mode` 결과를 검증한다.
- 기존 scenario repository CRUD 테스트는 회귀 없이 유지된다.

### Non-Goals
- DB schema 변경
- SQLite busy timeout, synchronous level, checkpoint 정책 튜닝
- 다른 embedded DB 또는 local SIP server sqlite 설정 변경

### Open Questions
- 없음. 현재 범위는 repository 초기화 옵션과 regression test만으로 닫힌다.

### Suggested Validation
- `go test ./internal/scenario -count=1`
- `go test ./internal/engine -run 'TestExecuteAnswer|TestAnswer' -count=1`
- `manual: 앱 재시작 후 scenarios.db에 대해 PRAGMA journal_mode를 조회했을 때 wal인지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - repository initialization: `internal/scenario/repository.go`
  - regression test: `internal/scenario/repository_test.go`
- Shared files to avoid touching in parallel:
  - `internal/scenario/repository.go`
  - `internal/scenario/repository_test.go`
- Likely sequential dependencies:
  - 먼저 repository open path에서 WAL을 강제한 뒤, 그 다음 같은 파일 DB를 직접 조회하는 test를 추가하는 순서가 안전하다.
