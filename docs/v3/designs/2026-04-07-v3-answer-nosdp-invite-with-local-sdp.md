---
feature: answer-nosdp-invite-with-local-sdp
status: plan_ready
created_at: 2026-04-07T14:25:00+09:00
---

# Answer No-SDP Invite With Local SDP

## Goal

수신 INVITE에 SDP offer가 없는 경우에도 `Answer`가 실패하지 않고, 현재 SIP instance가 줄 수 있는 local media 정보를 담은 SDP를 `200 OK`에 실어 응답하도록 맞춘다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `internal/engine/executor.go`의 `executeAnswer`는 `serverSession.AnswerOptions(opts)`를 항상 호출한다.
  - `diago v0.27.0`의 `DialogServerSession.answerSession()`은 `InviteRequest.Body()`가 없으면 `no sdp present in INVITE`로 실패한다.
  - 같은 라이브러리에 `DialogServerSession.AnswerLate()`가 있어 local SDP를 담은 `200 OK`를 먼저 보내고, ACK의 SDP를 late offer로 처리할 수 있다.
  - `internal/engine/instance_manager.go`는 instance 생성 시 `diago.WithMediaConfig(diago.MediaConfig{Codecs: ...})`를 넣고 있어 local media config 자체는 이미 있다.
- User brief:
  - inbound call에서 `Answer incoming call` 뒤에 `Answer failed: no sdp present in INVITE`가 발생하고 통화가 끝난다.
  - 기대 동작은 No-SDP INVITE를 받아도 `200 OK`에 내가 줄 수 있는 미디어 정보 SDP를 실어서 응답하는 것이다.

## Plan Handoff
### Scope for Planning
- inbound INVITE body 존재 여부를 기준으로 `executeAnswer`가 normal offer-answer 경로와 late-offer 경로를 최소 분기하도록 설계한다.
- offerless INVITE에서는 현재 instance media config로 생성한 local SDP를 `200 OK`에 싣는 answer path를 연결한다.
- 기존 SDP 포함 INVITE 경로의 `OnMediaUpdate`/`OnRefer` 동작과 codec negotiation failure handling이 회귀하지 않도록 regression test를 추가한다.

### Success Criteria
- inbound INVITE에 SDP body가 없어도 `Answer` command가 `Answer failed: no sdp present in INVITE`로 끝나지 않는다.
- No-SDP INVITE 응답의 `200 OK`가 `application/sdp` body를 포함하고, local instance codec/media 설정에서 생성된 SDP를 실어 보낸다.
- SDP가 이미 있는 기존 inbound INVITE answer 흐름은 계속 정상 동작하고, 기존 hold/retrieve 및 REFER 콜백 경로를 깨뜨리지 않는다.
- regression test로 No-SDP invite answer path를 고정하고, 가능하면 기존 SDP invite answer path가 그대로 통과하는지도 함께 검증한다.

### Non-Goals
- UI에 media answer 설정을 추가하는 작업
- outbound INVITE/ACK/PRACK 처리 변경
- PBX vendor별 특수 SDP/헤더 호환성 확장

### Open Questions
- 없음. 이번 slice는 offerless inbound INVITE를 late-offer answer 경로로 수용하는 최소 변경 범위로 닫는다.

### Suggested Validation
- `go test ./internal/engine -run "TestExecuteAnswer|TestAnswer" -count=1`
- 필요 시 `go test ./internal/engine -count=1`
- manual: No-SDP INVITE를 보내고 `Answer succeeded`가 찍히며 `200 OK`에 SDP body가 포함되는지 확인
- manual: 기존 SDP 포함 inbound call answer, hold/retrieve, REFER 관련 기본 시나리오가 깨지지 않는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/executor.go`의 answer 분기 또는 helper
  - `internal/engine/executor_test.go` 또는 `internal/engine/integration_test.go`의 regression test
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
- Likely sequential dependencies:
  - late-offer answer 진입 조건과 helper shape를 먼저 고정한 뒤 테스트를 붙여야 한다.
