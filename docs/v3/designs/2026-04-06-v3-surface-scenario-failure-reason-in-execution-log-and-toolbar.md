---
feature: surface-scenario-failure-reason-in-execution-log-and-toolbar
status: plan_ready
created_at: 2026-04-06T16:45:00+09:00
---

# Surface Scenario Failure Reason In Execution Log And Toolbar

## Goal

시나리오 실행 중 `MakeCall` 같은 command가 실패하면, 사용자가 execution log와 toolbar 상태만 보고도 실패 원인을 바로 확인할 수 있게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - backend `internal/engine/executor.go`는 node 실행 실패 시 node state만 `failed`로 바꾸고, 해당 에러 문자열을 action log로 남기지 않는다.
  - backend `internal/engine/events.go`는 시나리오 전체 실패 이유를 `scenario:failed` 이벤트의 `error` 필드로 보낸다.
  - frontend `execution-store`는 `scenario:failed`를 받으면 현재 `failed` 상태와 `scenarioError`를 보존하지 않고 바로 idle reset 처리한다.
  - 현재 UI action log에는 `MakeCall to 4603`까지만 보이고, 실제 `Invite failed ...` 같은 reason은 안 보인다.
- User brief:
  - "지금 makecall이 실패하는것같은데"
  - 현재 로그만으로는 왜 실패했는지 확인이 어렵다.

## Plan Handoff
### Scope for Planning
- backend node execution 실패 시 error action log를 남겨 실제 에러 문자열을 log panel에 노출한다.
- frontend execution store가 `scenario:failed`를 idle reset하지 말고 `failed` + `scenarioError`를 유지하게 만든다.
- toolbar나 existing execution UI에서 failed 상태가 보존되도록 regression test를 추가한다.

### Success Criteria
- `MakeCall` 같은 command 실패 시 execution log에 실제 failure reason이 error level로 남는다.
- 시나리오 전체 실패 후 execution status가 곧바로 idle로 지워지지 않고 `failed`로 남는다.
- `scenarioError`가 store에 보존되어 후속 UI 소비가 가능하다.
- 기존 completed/stopped reset semantics는 유지된다.

### Non-Goals
- SIP INVITE 실패 원인 자체 수정
- 새로운 전용 에러 패널 디자인
- backend event schema 재설계

### Open Questions
- 없음. 이번 slice는 기존 log/toolbar surface만 보강한다.

### Suggested Validation
- `go test ./internal/engine -run "Test.*" -count=1`
- `npm --prefix frontend test -- execution-store execution-log execution-toolbar`
- manual: `MakeCall` 실패 시 action log에 error entry가 추가되고 toolbar status가 `failed`로 남는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/executor.go` + 관련 engine tests
  - `frontend/src/features/execution/store/*` + execution component tests
- Shared files to avoid touching in parallel:
  - execution store/types
- Likely sequential dependencies:
  - backend error log shape를 정한 뒤 frontend failed-state test를 맞추는 편이 안전하다.
