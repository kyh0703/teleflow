---
feature: cleanup-unregister-closed-transport
status: plan_ready
created_at: 2026-04-17T16:20:00+09:00
---

# Cleanup Unregister Closed Transport

## Goal

- register-enabled scenario가 자연 종료될 때 cleanup `Unregister`가 닫힌 transport를 재사용하지 않도록 cleanup ordering을 바로잡는다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/surface-unregister-cleanup-failure.md`
- Existing system facts:
  - scenario run goroutine는 `internal/engine/engine.go`에서 chain 종료 후 `cancel()`과 `cleanup()`을 순서대로 호출한다.
  - register keepalive/unregister는 `internal/engine/instance_manager.go`의 `managedRegisterTransaction`이 담당한다.
  - register client는 instance listener port(`inst.Port`)를 재사용하도록 생성된다.
  - cleanup은 `InstanceManager.Cleanup()`에서 `tx.Unregister()` 후 `tx.Close()`와 instance listener cancel을 수행한다.
- Bug brief:
  - `Disconnected` event 뒤 scenario cleanup이 시작되면 `REGISTER` unregister가 `write udp ... use of closed network connection`로 실패한다.
- Reproduction:
  - register-enabled instance가 있는 scenario를 실행한다.
  - call 종료로 chain이 자연 완료되게 만든다.
  - cleanup 단계에서 action log에 `Unregister failed ... use of closed network connection`가 찍힌다.
- Expected vs Actual:
  - Expected: cleanup이 unregister를 정상 전송하고 cleanup을 끝낸다.
  - Actual: cleanup 시작 전 transport가 먼저 닫혀 unregister write가 실패한다.
- Suspected Cause:
  - scenario completion path가 `cleanup()`보다 먼저 execution context를 cancel해 listener/register transport를 닫고, cleanup이 같은 register client를 뒤늦게 재사용한다.
- Regression Risk:
  - cleanup ordering을 바꾸면 register keepalive goroutine, completion/stopped event emission, cleanup trace timing이 영향을 받을 수 있다.

## Plan Handoff
### Scope for Planning
- scenario natural completion path의 `cancel` / `cleanup` ordering을 점검하고 unregister가 transport close 전에 실행되도록 수정한다.
- ordering contract를 regression test로 고정한다.
- 기존 unregister failure visibility/logging contract는 유지한다.

### Success Criteria
- register-enabled scenario가 자연 종료될 때 cleanup unregister가 더 이상 `use of closed network connection`로 실패하지 않는다.
- cleanup ordering regression test가 completion path에서 unregister 시점의 context/transport 상태를 검증한다.
- 기존 cleanup completion/failure tests는 계속 통과한다.

### Non-Goals
- stop 버튼 경로 전체를 재설계하지 않는다.
- REGISTER request shape, cleanup log wording, register auth 동작은 바꾸지 않는다.
- SIP settings UI나 scenario graph contract는 건드리지 않는다.

### Open Questions
- 없음. 현재 로그와 code path가 ordering bug로 충분히 수렴한다.

### Suggested Validation
- `go test ./internal/engine -run 'TestStartScenario|TestIntegration_RegisterCleanup' -count=1`
- `go test ./internal/engine -count=1`
- `manual: register-enabled scenario를 자연 종료시켜 cleanup unregister failure log가 사라졌는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/engine.go`
  - `internal/engine/register_test.go`
  - 필요 시 `internal/engine/integration_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/engine.go`
  - `internal/engine/register_test.go`
- Likely sequential dependencies:
  - cleanup ordering을 먼저 수정한 뒤 completion-path regression test expectation을 고정하는 순서가 안전하다.
