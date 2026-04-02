---
feature: answer-200-ok-delay
status: plan_ready
created_at: 2026-04-02T21:34:45+09:00
---

# Answer 200 OK Delay

## Goal

- `Answer` 커맨드가 수신 직후 즉시 `200 OK`를 보내지 않고, `180 Ringing` 이후 약 200~300ms 텀을 둔 뒤 응답하도록 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 `internal/engine/executor.go`의 `executeAnswer`는 `DialogServerSession.AnswerOptions()`를 즉시 호출한다.
  - `internal/engine/integration_test.go`의 2자 통화 시나리오는 `INCOMING -> Answer`를 바로 연결해 즉시 응답 흐름을 검증한다.
  - 사용자 요구는 `180 -> 200` 사이에 짧은 고정 지연을 넣어 상대 단말이 즉시 응답으로 오동작하지 않게 만드는 것이다.
- User brief:
  - 우리 Answer동작은 180 -> 200을 보내야되는데 텀이 없이 바로 보내면 안돼 한 200 -> 300ms 정도에 텀을 두고 보내야되거든 그거 구현해주

## Plan Handoff
### Scope for Planning
- backend `Answer` 실행 경로에서 `200 OK` 전송 직전에 200~300ms 범위의 고정 지연을 추가한다.
- 기존 scenario schema, `Answer` 노드 UI, 저장 포맷은 변경하지 않는다.
- 지연이 실제 회귀 없이 유지되도록 integration test를 보강한다.

### Success Criteria
- `Answer` 실행 시 `200 OK`가 즉시 전송되지 않고 약 200~300ms 후에 전송된다.
- `Answer` 커맨드의 기존 사용 방식과 UI 계약은 그대로 유지된다.
- 2자 통화 integration test가 계속 통과하고, 지연 동작을 회귀로 잡을 수 있다.
- 변경 범위는 `Answer` 처리에 한정되고 다른 SIP command의 동작은 바뀌지 않는다.

### Non-Goals
- Answer 지연 시간을 사용자 설정값으로 노출하는 변경
- 모든 command에 공통 sleep/retry 계층을 도입하는 리팩터링
- SIP event 모델이나 scenario graph 연결 규칙 자체를 바꾸는 작업

### Open Questions
- 없음. 우선은 요청 범위대로 backend 내부의 고정 지연으로 닫는다.

### Suggested Validation
- `go test ./internal/engine -run '^(TestIntegration_TwoPartyCall|TestIntegration_V1_0_MakeCallAnswerRelease_Parse)$'`
- `go test ./internal/engine`
- manual: 로컬 SIP 서버에서 `INCOMING -> Answer` 시나리오를 실행해 `180 Ringing` 뒤 약간의 텀 후 `200 OK`가 가는지 로그로 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - Answer executor path: `internal/engine/executor.go`
  - regression tests: `internal/engine/integration_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/integration_test.go`
  - `docs/v2/plans/answer-200-ok-delay.md`
- Likely sequential dependencies:
  - delay를 어디에 두는지 executor 경로를 먼저 확정한 뒤 integration test 기대 동작을 맞춘다.
