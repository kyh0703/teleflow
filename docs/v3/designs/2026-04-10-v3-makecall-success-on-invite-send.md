---
feature: makecall-success-on-invite-send
status: plan_ready
created_at: 2026-04-10T17:10:00+09:00
---

# MakeCall Success On Invite Send

## Goal

- `MakeCall` command의 성공 기준을 "상대가 `200 OK`를 보내고 ACK까지 왕복 완료됐다"가 아니라 "outbound INVITE를 정상적으로 보냈다"로 분리한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md`
- Existing system facts:
  - 현재 `internal/engine/executor.go`의 `executeMakeCall`은 `instance.UA.Invite(...)` 반환 뒤에만 success를 기록한다.
  - `diago v0.28.0`의 `Diago.Invite()`는 answer를 기다리고 내부에서 ACK까지 보낸 뒤 반환한다.
  - 현재 구현은 `MakeCall succeeded`와 `CONNECTED` emit이 사실상 같은 시점에 발생한다.
  - 이미 `CONNECTED` feature의 설계 의도는 "실제 연결 성립 확인은 ACK 이후 event로 기다린다"는 것이다.
- User brief:
  - `MakeCall`의 성공 기준은 INVITE를 보내는 것이어야 하고, 실제 연결 성립 확인은 별도 `CONNECTED` event가 맡는 편이 맞다.

## Plan Handoff
### Scope for Planning
- outbound call 시작 경로를 `INVITE 송신` 단계와 `answer/ACK 완료` 단계를 분리한다.
- `MakeCall` command는 INVITE 송신이 성공하면 즉시 완료되도록 바꾼다.
- `CONNECTED` event는 계속 실제 연결 성립 기준을 담당하게 유지한다.
- 기존 테스트와 로그 계약 중 이번 semantics 변경에 직접 연결된 부분만 갱신한다.

### Success Criteria
- `MakeCall` command는 outbound INVITE를 정상적으로 보냈다면 `200 OK`와 ACK를 기다리지 않고 성공 완료된다.
- `CONNECTED` event의 의미는 계속 "응답과 ACK를 거친 실제 연결 성립"으로 유지된다.
- INVITE를 보내기 전 단계의 오류(번호 해석 실패, URI 파싱 실패, 초기 송신 실패)는 계속 `MakeCall` command failure로 남는다.
- backend 테스트가 `MakeCall`과 `CONNECTED`의 분리된 semantics를 검증한다.

### Non-Goals
- 새로운 failure event를 추가하는 작업
- execution timeline 표현 자체를 다시 설계하는 작업
- `Answer`, `Respond`, `Release` 등 다른 command의 성공 기준 변경

### Open Questions
- `CONNECTED`를 기다리지 않는 시나리오에서 post-INVITE setup failure를 어떤 event로 다룰지는 이번 slice 범위 밖이다. 이번 변경에서는 기존 로그/후속 event 흐름을 깨지 않는 선에서만 정리한다.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `manual: 기본 발신/수신 시나리오에서 MakeCall 다음 노드가 바로 진행되고, CONNECTED event는 여전히 ACK 이후에만 통과하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - 필요 시 `internal/engine/integration_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
- Likely sequential dependencies:
  - outbound invite helper shape를 먼저 정한 뒤 테스트 기대값을 갱신해야 한다.
