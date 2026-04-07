---
feature: keep-incoming-dialog-open-until-answer
status: plan_ready
created_at: 2026-04-07T18:20:00+09:00
---

# Keep Incoming Dialog Open Until Answer

## Goal
- inbound INVITE를 `INCOMING` 이벤트로 전달한 뒤 `Answer` 노드가 실제로 처리할 때까지 dialog가 premature hangup 없이 살아 있도록 만들어, offerless INVITE와 기존 SDP 포함 INVITE 모두 `480 Temporarly unavailable` 없이 정상 answer 흐름으로 들어가게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/answer-nosdp-invite-with-local-sdp.md`
- Existing system facts:
  - `internal/engine/instance_manager.go`는 `diago.UA.Serve` callback에서 inbound dialog를 `incomingCh`에 넣고 바로 반환한다.
  - `diago`는 serve callback이 끝나면 server dialog에 `Hangup()`을 호출하고, confirmed 이전 state면 `480 Temporarly unavailable`를 보낸다.
  - `internal/engine/executor.go`의 `executeIncoming`/`executeAnswer`는 callback 바깥에서 비동기로 dialog를 소비한다.
- User brief:
  - main에 merge된 no-SDP answer 변경 이후에도 실제 런타임에서 offerless INVITE가 `480 Temporarly unavailable`로 종료된다.
  - no-SDP INVITE면 로컬 media codec 정보로 answer가 나가야 한다.

## Plan Handoff
### Scope for Planning
- inbound dialog를 callback 반환 시점에 바로 정리하지 않도록 엔진-수신 경로를 수정한다.
- `executeIncoming`과 `executeAnswer`가 기존 시나리오 계약을 유지하면서도 callback 수명과 연동되도록 최소한의 상태/동기화만 추가한다.
- premature 480 regression을 재현하고 고정하는 테스트를 추가한다.

### Success Criteria
- offerless inbound INVITE가 `INCOMING -> Answer` 흐름에서 callback 반환 전에 dialog가 유지되어 `AnswerLate()`까지 도달한다.
- SDP가 포함된 inbound INVITE도 기존 `AnswerOptions()` 경로에서 premature `480` 없이 유지된다.
- answer 전에 scenario cleanup이나 timeout이 발생하면 dialog 정리 책임이 명확하고, 성공 경로에서만 `200 OK` SDP가 나간다.
- 회귀 테스트가 inbound callback premature return을 재현하고 수정 후 통과한다.

### Non-Goals
- inbound call handling 전체 구조를 다른 concurrency 모델로 재작성하지 않는다.
- `INCOMING`/`Answer` 노드 계약이나 scenario graph 의미를 바꾸지 않는다.
- unrelated SIP progress, release, transfer 경로는 이번 범위에 포함하지 않는다.

### Open Questions
- callback을 answer 완료까지 block할지, 별도 ack/close 신호를 두고 `executeIncoming` 또는 cleanup에서 release할지 구현 난이도를 비교해야 한다.
- timeout/abort 시점에 callback 대기 goroutine이 누수되지 않도록 어떤 cancellation source를 쓸지 확인이 필요하다.

### Suggested Validation
- `go test ./internal/engine -run "TestExecuteIncoming|TestExecuteAnswer|TestAnswer" -count=1 -timeout 30s`
- `go test ./internal/engine -count=1`
- manual: no-SDP INVITE 수신 후 `INCOMING` 로그 뒤에 즉시 `480`이 나가지 않고 `Answer` 후 `200 OK` SDP가 나가는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - 필요 시 `internal/engine/instance_manager_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
- Likely sequential dependencies:
  - inbound dialog lifetime 설계 후 executor/instance manager 수정
  - 그 다음 regression test 추가와 verification
