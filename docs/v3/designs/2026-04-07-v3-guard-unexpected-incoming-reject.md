---
feature: guard-unexpected-incoming-reject
status: plan_ready
created_at: 2026-04-07T18:10:00+09:00
---

# Guard Unexpected Incoming Reject

## Goal
- PR `#76`의 inbound dialog lifetime fix 위에 작은 follow-up을 얹어, unexpected incoming call reject goroutine이 이미 종료된 dialog를 다시 reject하려다 불필요한 warning을 남기지 않게 하고 `forwardIncomingDialog`의 dialog context 참조도 한 번만 읽도록 정리한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/keep-incoming-dialog-open-until-answer.md`
- Existing system facts:
  - open PR `#76` head branch는 `fix/v3-keep-incoming-dialog-open-until-answer`다.
  - `internal/engine/executor.go`는 unexpected incoming call을 비동기로 reject한다.
  - `internal/engine/instance_manager.go`는 `inDialog.Context()`를 select와 wait 단계에서 두 번 읽는다.
  - `sipgo.DialogUA.ReadInvite()`는 dialog init 후 context를 세팅하지만, 후속 guard를 넣으면 warning noise와 defensive consistency를 줄일 수 있다.
- User brief:
  - Gemini review에서 제안한 defensive guard 중 의미 있는 작은 후속 패치를 진행한다.

## Plan Handoff
### Scope for Planning
- reject goroutine 시작 전에 dialog context가 이미 종료됐는지 확인하는 최소 guard를 추가한다.
- `forwardIncomingDialog`가 dialog context를 한 번만 읽고 그대로 넘기도록 정리한다.
- 관련 regression test를 필요한 범위만 보강한다.
- 변경은 PR `#76`의 동일 head branch에 추가 커밋으로 얹는다.

### Success Criteria
- already-ended dialog에 대해 unnecessary reject warning이 발생하지 않는다.
- `forwardIncomingDialog`는 단일 `dialogCtx` reference만 사용한다.
- 기존 `keep-incoming-dialog-open-until-answer` 검증이 유지된다.

### Non-Goals
- inbound lifetime 구조를 다시 바꾸지 않는다.
- reject 정책이나 status code를 바꾸지 않는다.
- 새 plan/PR을 따로 열지 않고 기존 PR `#76`에만 추가한다.

### Open Questions
- 없음. 변경 범위는 defensive guard 수준으로 충분히 작다.

### Suggested Validation
- `go test ./internal/engine -run "TestForwardIncomingDialog|TestExecuteAnswer|TestAnswer" -count=1 -timeout 30s`
- `go test ./internal/engine -count=1`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `internal/engine/executor.go`
- Likely sequential dependencies:
  - guard 추가 후 관련 regression test 확인
