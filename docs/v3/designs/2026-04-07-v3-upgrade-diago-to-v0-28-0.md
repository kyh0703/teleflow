---
feature: upgrade-diago-to-v0-28-0
status: plan_ready
created_at: 2026-04-07T15:02:00+09:00
---

# Upgrade Diago To v0.28.0

## Goal

`github.com/emiago/diago`를 `v0.28.0`으로 올리고, 현재 SIP engine의 answer/hold/refer/register 경로가 회귀 없이 계속 동작하도록 맞춘다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 프로젝트는 `go.mod`에서 `github.com/emiago/diago v0.27.0`과 `github.com/emiago/sipgo v1.2.0`을 사용한다.
  - `internal/engine/instance_manager.go`, `internal/engine/executor.go`, `internal/engine/register_test.go`, `internal/engine/instance_manager_test.go`, `internal/engine/executor_test.go`가 `diago` API를 직접 사용한다.
  - `v0.28.0` 릴리스 노트는 re-INVITE handling, Hold/Unhold, REFER handling 관련 변경을 포함한다.
  - 현재 offerless inbound answer 대응은 `internal/engine/executor.go`에서 `AnswerLate()` callback 한계를 `reflect`/`unsafe` shim으로 보완하고 있다.
- User brief:
  - `diago v0.28.0`으로 업그레이드를 진행한다.
  - 업그레이드 과정에서 큰 문제는 없을 것 같으니 바로 적용해 본다.

## Plan Handoff
### Scope for Planning
- `go.mod`/`go.sum`의 `diago` 버전을 `v0.28.0`으로 올리고, 필요한 경우 동반 모듈 해상 결과를 반영한다.
- 업그레이드 후 컴파일/테스트 실패가 나는 실제 `diago` 연동 지점을 최소 수정으로 맞춘다.
- answer/hold/refer/register 관련 기존 engine regression이 계속 통과하는지 검증하고, 새 버전에서 불필요해진 우회 코드가 있으면 제거 가능 여부를 확인한다.

### Success Criteria
- 프로젝트가 `github.com/emiago/diago v0.28.0` 기준으로 빌드되고 `go test ./internal/engine -count=1`이 통과한다.
- 현재 offerless inbound answer regression (`TestExecuteAnswer|TestAnswer`)이 계속 통과한다.
- hold/refer/register 관련 기존 engine 테스트가 회귀 없이 통과한다.
- 업그레이드 후에도 기존 engine 동작 계약이 유지되고, 필요한 경우에만 최소 호환 수정이 들어간다.

### Non-Goals
- SIP 기능 추가 도입 자체를 별도 사용자 기능으로 노출하는 작업
- 프론트엔드 변경
- `diago` 외 다른 대형 의존성 동시 업그레이드

### Open Questions
- `v0.28.0`에서도 `AnswerLate()`가 callback 옵션을 받지 않는다면 현재 shim은 그대로 유지해야 한다.
- `v0.28.0`가 `sipgo` 상위 버전을 암묵적으로 끌어올릴 경우, engine 테스트 범위를 넘어서는 추가 호환 수정이 필요할 수 있다.

### Suggested Validation
- `go test ./internal/engine -run "TestExecuteAnswer|TestAnswer" -count=1 -timeout 20s`
- `go test ./internal/engine -count=1`
- 필요 시 `go test ./...`

### Parallelization Hints
- Candidate write boundaries:
  - `go.mod`, `go.sum`
  - `internal/engine/*.go`, `internal/engine/*_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/instance_manager.go`
  - `go.mod`
  - `go.sum`
- Likely sequential dependencies:
  - dependency bump와 compile fix를 먼저 반영한 뒤 regression test를 정리해야 한다.
