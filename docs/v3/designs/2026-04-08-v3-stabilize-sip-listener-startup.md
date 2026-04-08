---
feature: stabilize-sip-listener-startup
status: plan_ready
created_at: 2026-04-08T14:25:00+09:00
---

# Stabilize SIP Listener Startup

## Goal

- SIP listener startup을 ready-aware로 만들고 startup error를 숨기지 않게 해서, cleanup listen-port regression test와 실제 runtime startup 모두를 결정적으로 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/return-ui-to-idle-after-scenario-cleanup.md`
- Existing system facts:
  - `internal/engine/instance_manager.go`의 `StartServing()`은 각 instance의 `UA.Serve(...)`를 goroutine으로 띄우고 즉시 `nil`을 반환한다.
  - `github.com/emiago/diago`의 `Serve()`는 내부 listener ready 이전 bind error를 반환할 수 있고, `ServeBackground()`는 ready signal을 기다린 뒤 반환한다.
  - 현재 구현은 `UA.Serve(...)`의 반환값을 버리기 때문에 listener bind 실패가 테스트와 runtime에서 조용히 사라질 수 있다.
  - `internal/engine/instance_manager_test.go`의 `TestCleanup_ReleasesListenPort`는 `StartServing()` 직후 같은 UDP port를 반복해서 직접 bind해 보며 listener가 port를 claim했는지 확인하는데, 이 방식이 startup bind와 경쟁하면서 플래키하게 실패한다.
- User brief:
  - main 브랜치에서 깨지는 테스트 원인을 확인했고, startup race를 없애는 방향으로 고치고 싶다.

## Plan Handoff
### Scope for Planning
- `StartServing()`이 listener ready 또는 startup error를 관찰한 뒤 반환하도록 backend startup path를 바꾼다.
- startup bind 실패가 더 이상 silent failure가 되지 않도록 `StartServing()` 호출자에게 명시적으로 전달한다.
- `TestCleanup_ReleasesListenPort`를 startup race를 일으키지 않는 방식으로 바꾸고, startup error propagation도 함께 검증한다.

### Success Criteria
- `StartServing()`은 SIP listener가 실제로 ready된 뒤에만 성공 반환하고, startup bind 실패 시 에러를 반환한다.
- `TestCleanup_ReleasesListenPort`가 더 이상 port claim race 때문에 플래키하게 실패하지 않는다.
- `go test ./internal/engine -count=1`이 현재 기준으로 통과한다.

### Non-Goals
- SIP registration, call routing, cleanup semantics 자체를 변경하는 작업
- frontend execution log/timeline 렌더링 변경
- 포트 할당 정책 자체를 재설계하는 작업

### Open Questions
- 없음. 원인은 startup readiness와 error propagation 부재로 충분히 좁혀졌다.

### Suggested Validation
- `go test ./internal/engine -run "TestCleanup_ReleasesListenPort|TestStartServing" -count=1`
- `go test ./internal/engine -count=1`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
- Likely sequential dependencies:
  - startup contract를 먼저 고정한 뒤 cleanup/startup tests를 그 계약에 맞춰 보정하는 순서가 안전하다.
