---
feature: surface-unregister-cleanup-failure
status: plan_ready
created_at: 2026-04-08T17:34:24+09:00
---

# Surface Unregister Cleanup Failure

## Goal
- cleanup 단계에서 unregister `REGISTER`가 `200 OK`가 아닌 응답으로 실패하면, 실제 failure reason을 execution action log에 남겨 UI에서 unregister 실패를 바로 확인할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
  - `docs/v3/completed/track-register-messages-in-execution-log.md`
- Existing system facts:
  - `internal/engine/engine.go`는 cleanup 시작/완료 action log만 남기고, cleanup 내부 unregister 실패는 별도 action log로 surface하지 않는다.
  - `internal/engine/instance_manager.go`의 `Cleanup()`은 `tx.Unregister(ctx)` 반환값을 무시해서 현재 UI에서는 unregister가 실패했는지 알 수 없다.
  - SIP trace 자체는 이미 execution log로 올라오므로 `REGISTER -> 404 Not Found` 흔적은 보이지만, cleanup lifecycle failure로 해석해야 하는지 사용자가 즉시 알기 어렵다.
  - execution log는 기존 error level action log를 이미 렌더링할 수 있으므로, 이번 slice는 backend action log 보강만으로 닫을 가능성이 높다.
- User brief:
  - unregister가 `404`로 끝날 때 “안 갔는지/실패했는지” 구분이 어려우니, unregister 실패를 action log로 올려 UI에서 바로 보이게 해달라.

## Plan Handoff
### Scope for Planning
- cleanup unregister 실패를 무시하지 말고 backend action log로 기록하는 최소 경로를 정한다.
- action log 메시지에는 실패한 unregister의 실제 SIP reason(`404 Not Found` 등)이 들어가도록 계약을 고정한다.
- cleanup 전체 semantics나 unregister request shape 자체는 바꾸지 않고, visibility만 보강한다.
- backend tests를 추가하거나 갱신해 unregister failure가 cleanup 중 action log에 남는지 검증한다.

### Success Criteria
- cleanup unregister가 non-200 응답 또는 transport error로 실패하면 execution log에 error level action log가 남는다.
- failure log는 어떤 instance에서 어떤 unregister가 실패했고 reason이 무엇인지 바로 읽을 수 있다.
- cleanup은 기존처럼 완료되더라도 unregister failure가 더 이상 조용히 삼켜지지 않는다.
- 관련 backend tests가 실패/성공 visibility 계약을 검증한다.

### Non-Goals
- unregister request shape, digest auth, retry, cleanup timeout semantics 변경
- registrar/vendor 호환성 문제 자체를 해결하는 작업
- execution log/timeline 전체 UI 재설계
- unregister 실패 시 cleanup을 hard-fail로 바꾸는 작업

### Open Questions
- 없음. 이번 slice는 failure visibility만 추가하는 단일 backend 변경으로 닫을 수 있다.

### Suggested Validation
- `go test ./internal/engine -run "TestCleanup_AllowsUnregisterTraceCallbacks|TestIntegration_RegisterCleanupCompletesAfterUnregisterTrace" -count=1`
- `go test ./internal/engine -count=1`
- `manual: register-enabled scenario 실행 후 cleanup unregister가 404로 실패하는 케이스에서 execution log에 unregister failure reason이 error level로 남는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/integration_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `internal/engine/integration_test.go`
- Likely sequential dependencies:
  - unregister failure를 어떤 action log 형태로 고정할지 먼저 정한 뒤, unit/integration tests를 그 계약에 맞춰 보강하는 순서가 안전하다.
