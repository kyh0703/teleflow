---
feature: answer-direct-200-ok-contract
status: plan_ready
created_at: 2026-04-14T18:05:00+09:00
---

# Answer Direct 200 OK Contract

## Goal

- inbound `Answer` command가 별도 `Ringing/Respond(180)` 없이 실행될 때 `180 Ringing`을 보내지 않고 바로 `200 OK` answer path를 사용한다는 현재 계약을 확인하고, 그 동작을 regression test로 고정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/answer-nosdp-invite-with-local-sdp.md`
  - `docs/v3/completed/add-sip-respond-command.md`
- Existing system facts:
  - `internal/engine/executor.go`의 `executeAnswer`는 pending inbound dialog를 조회한 뒤 `executeInboundAnswer(...)`를 호출하고, `serverSession.Ringing()` 또는 provisional response 전송 코드를 거치지 않는다.
  - `docs/v3/designs/2026-04-08-v3-add-sip-respond-command.md`는 `Answer`를 `200 OK` 전용 path로 유지하고, `180 Ringing`은 `Respond(180)` 또는 `Ringing` command가 담당한다고 명시한다.
  - 현재 `internal/engine/executor_test.go`는 `executeAnswer` 결과가 `200 OK`인지 검증하지만, 그 전에 `180 Ringing`이 없었는지는 명시적으로 고정하지 않는다.
  - `internal/engine/executor_test.go`와 `internal/engine/integration_test.go`에는 inbound answer 관련 테스트 인프라가 이미 있다.
- User brief:
  - `우리지금 Answer하면 180 안보내고 바로 200 OK로 처리하는지 확인해줘`

## Plan Handoff
### Scope for Planning
- 현재 backend 구현과 기존 문서를 기준으로 `Answer`의 canonical SIP 응답 계약을 확인한다.
- targeted regression test를 추가해 `Answer`가 standalone path에서 `180 Ringing`을 선행 전송하지 않는다는 사실을 고정한다.
- 필요하면 기존 테스트 expectation을 최소 범위로 보강하되, `Ringing`/`Respond` semantics는 건드리지 않는다.

### Success Criteria
- 코드/테스트 기준으로 `Answer`가 별도 `Ringing` 없이 직접 `200 OK`를 보내는 현재 동작이 확인된다.
- regression test가 `Answer` 경로에서 `180 Ringing`이 선행되지 않음을 명시적으로 검증한다.
- `Ringing` 또는 `Respond(180)` command의 기존 provisional response contract는 변경되지 않는다.

### Non-Goals
- inbound call state machine 재설계
- `Ringing` 또는 `Respond` command 동작 변경
- frontend builder copy/UI 변경
- 수동 SIP 패킷 캡처 툴 추가

### Open Questions
- 없음. 현재 범위는 `Answer` contract 확인과 regression test 보강만으로 닫힌다.

### Suggested Validation
- `go test ./internal/engine -run 'TestExecuteAnswer|TestAnswer' -count=1`
- `go test ./internal/engine -run 'TestExecuteAnswer_SendsDirect200WithoutPrior180|TestExecuteRinging' -count=1`
- `manual: INCOMING -> Answer 단독 시나리오에서 180 없이 200 OK가 바로 보이는지 execution timeline 또는 SIP trace로 확인`

### Parallelization Hints
- Candidate write boundaries:
  - answer regression test: `internal/engine/executor_test.go`
  - 필요 시 supporting integration expectation: `internal/engine/integration_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
  - `internal/engine/executor.go`
- Likely sequential dependencies:
  - 먼저 current contract를 코드와 기존 문서로 확인한 뒤, 그 contract를 가장 작은 targeted test로 고정하는 순서가 안전하다.
