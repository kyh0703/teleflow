---
feature: register-avoid-listener-bind-conflict
status: plan_ready
created_at: 2026-04-14T19:20:00+09:00
---

# Register Avoid Listener Bind Conflict

## Goal

- scenario start 시 SIP listener는 이미 성공적으로 bind됐는데, 이어지는 `REGISTER` 시작에서 같은 local address/port를 다시 강제해 `address already in use`로 실패하는 문제를 제거한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-08-v3-stabilize-sip-listener-startup.md`
- Existing system facts:
  - `internal/engine/instance_manager.go`의 `buildRegisterClientRequest`는 register client 생성 시 `sipgo.WithClientConnectionAddr(<externalHost>:<inst.Port>)`와 `sipgo.WithClientPort(inst.Port)`를 함께 넘긴다.
  - 같은 instance의 listener는 `StartServing()`에서 이미 `BindHost`/`BindPort`로 해당 포트를 점유하고 있다.
  - 로그상 listener ready 직후 `REGISTER` transaction 생성이 `listen udp ... bind: address already in use`로 실패해 scenario start 전체가 중단된다.
  - `internal/engine/integration_test.go`에는 diago/sipgo client가 local port를 강제할 때 bind conflict가 날 수 있다는 기존 메모가 있다.
  - register request의 `Contact` header는 별도로 instance listener port를 advertise하므로, outbound client connection이 동일 local port를 실제로 다시 bind할 필요는 없다.
- User brief:
  - `지금 실행하면 binding하고 나서 실행할때 에러가나오네`
  - log excerpt:
    - `Listening on transport ... :15062`
    - `Registering DN 4604`
    - `initial register failed: fail to create transaction ... bind: address already in use`

## Plan Handoff
### Scope for Planning
- register client creation에서 listener가 이미 점유한 local address/port를 outbound client connection에 다시 강제하지 않도록 수정한다.
- request/Via/Contact contract 중 무엇을 listener port 기준으로 유지해야 하는지 명확히 정한다.
- listener port를 점유한 상태에서도 register request build/send가 bind conflict 없이 진행되는 regression test를 추가한다.
- 기존 register auth/unregister/contact request contract는 유지한다.

### Success Criteria
- scenario start에서 listener ready 이후 register-enabled instance가 더 이상 `address already in use`로 즉시 실패하지 않는다.
- register request의 `Contact` header는 기존처럼 instance DN/listener port를 유지한다.
- bind conflict regression test가 추가되어, listener port를 이미 점유한 상태에서 register request send 경로가 통과함을 검증한다.
- 관련 Go 테스트가 통과한다.

### Non-Goals
- register auth, retry, expiry semantics 변경
- SIP listener allocation 정책 전체 재설계
- outbound INVITE local-port policy 전체 변경
- frontend execution log wording 재작업

### Open Questions
- 없음. 현재 failure는 register client local bind 강제와 listener ownership 충돌로 설명 가능하고, fix scope도 `buildRegisterClientRequest` 주변으로 닫힌다.

### Suggested Validation
- `go test ./internal/engine -run "TestBuildRegister|TestRegisterClientRequest|TestStartScenario_RegisterOnly" -count=1`
- `go test ./internal/engine -count=1`
- `manual: register-enabled scenario를 실행했을 때 listener ready 후 즉시 bind conflict 없이 register 단계로 진행되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Likely sequential dependencies:
  - 먼저 register client가 어떤 local bind contract를 가져야 하는지 고정한 뒤, 그 계약을 재현하는 regression test를 붙이는 순서가 가장 안전하다.
