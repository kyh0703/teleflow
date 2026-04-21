---
feature: release-disconnected-missing-repeated-200-ok
status: plan_ready
created_at: 2026-04-21T00:00:00+09:00
---

# Release Disconnected Missing Repeated 200 OK

## Goal

- callee `Release` command가 성공했다고 기록된 뒤 caller의 `DISCONNECTED` event가 timeout 되는 문제를 확인하고, answer `200 OK` 재전송과 BYE 처리 경로를 정리해 실제 disconnect event가 발행되도록 고정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md`
  - `docs/v3/designs/2026-04-10-v3-makecall-success-on-invite-send.md`
  - `docs/v3/designs/2026-04-14-v3-answer-direct-200-ok-contract.md`
- Existing system facts:
  - `CONNECTED`는 call setup 완료 확인을 담당하고, `DISCONNECTED`는 이후 BYE/종료 신호를 기다리는 event다.
  - `Answer` command는 `180 Ringing` 없이 직접 `200 OK`를 보낼 수 있는 contract가 있고, `Ringing`/`Respond(180)`과 별도 path다.
  - outbound `MakeCall` 성공 기준은 INVITE 송신 성공이고, 실제 연결 확인은 `CONNECTED` event가 맡는다.
  - execution timeline은 SIP trace를 기반으로 INVITE/ACK/BYE와 response를 표시한다.
- Bug brief:
  - 사용자가 제공한 실행 로그에서 callee `1001`이 `Release call` 뒤 `Release succeeded [Send] BYE`를 기록하지만 caller `1000`의 `Waiting for Disconnected`가 10초 후 timeout 된다.
  - 첨부 이미지와 로그에서 answer 이후 caller 쪽에 같은 SIP call id의 `200 OK`가 여러 번 수신되는 것으로 보인다.
- Reproduction:
  - 두 DN을 등록한다.
  - `1000`이 `1001`로 `MakeCall`을 실행한다.
  - `1001`은 incoming을 받고 `180 Ringing` 후 `Answer`를 실행한다.
  - `1000`은 `CONNECTED` 후 `DISCONNECTED` event를 기다린다.
  - `1001`은 5초 timeout 뒤 `Release`를 실행한다.
  - 관측 로그:
    - `14:25:43.316 SIP [1000] [Recv] 200 OK <- call=5fc8...`
    - `14:25:43.816`, `14:25:44.817`, `14:25:46.817`, `14:25:50.817`에 동일 call id의 `200 OK`가 반복 수신된다.
    - `14:25:53.316 ACTION [1001] ... Release succeeded [Send] BYE -> call=7768...`
    - `14:25:53.324 ACTION [1000] ... Disconnected event timeout after 10s`
    - cleanup 중 `Failed to handle request error=hanguping call failed: transaction canceled req.method=INVITE`가 기록된다.
- Expected vs Actual:
  - Expected: callee `Release`가 BYE를 보내면 caller는 BYE를 수신/처리하고 `DISCONNECTED` event를 받아 timeout 없이 다음 단계로 진행한다.
  - Expected: answer `200 OK`는 ACK가 정상 처리되면 지속 재전송되지 않는다.
  - Actual: `Release succeeded` 로그는 나오지만 caller `DISCONNECTED` event가 timeout 된다.
  - Actual: caller timeline에 answer `200 OK`가 반복 수신되고, cleanup 시 INVITE transaction cancel 관련 오류가 남는다.
- Suspected Cause:
  - callee answer leg의 ACK 관측 또는 dialog transition이 완료되지 않아 UAS answer `200 OK` retransmission이 계속될 수 있다.
  - callee `Release`가 실제 established dialog BYE가 아니라 잘못된 invite/server session 또는 다른 call id leg에 대해 성공 처리되어 caller 쪽 event emission과 연결되지 않을 수 있다.
  - SIP trace parser/event bridge가 BYE 또는 BYE response를 normalized call id에 매핑하지 못해 `DISCONNECTED` event를 누락할 수 있다.
- Regression Risk:
  - SIP dialog lifecycle 변경은 `CONNECTED`, `DISCONNECTED`, `Answer`, `Release`, cleanup unregister 흐름에 영향을 줄 수 있다.
  - 200 OK retransmission 억제만 고치면 release event 누락이 남을 수 있고, 반대로 event만 합성하면 실제 BYE 실패를 숨길 수 있다.

## Plan Handoff
### Scope for Planning
- user log와 첨부 이미지 기준으로 answer 후 반복 `200 OK`와 release 후 missing `DISCONNECTED`가 같은 call lifecycle 문제인지 확인한다.
- `Release succeeded`가 실제 BYE 송신 성공과 remote BYE 처리 가능 상태를 의미하는지 backend implementation에서 검증한다.
- ACK 처리, dialog/session 저장, BYE 송수신, `DISCONNECTED` event 발행 경로를 최소 변경으로 정리한다.
- targeted regression test를 추가해 callee release 후 caller `DISCONNECTED`가 통과하고 answer `200 OK`가 ACK 후 무한 재전송되지 않는 것을 고정한다.

### Success Criteria
- 재현 시나리오에서 callee `Release` 이후 caller `DISCONNECTED` event가 timeout 없이 완료된다.
- answer 이후 정상 ACK 처리 상태에서는 같은 final `200 OK`가 계속 timeline에 반복 표시되지 않는다.
- `Release succeeded` 로그는 실제 BYE 송신/처리 경로와 모순되지 않는다.
- cleanup 중 `hanguping call failed: transaction canceled req.method=INVITE` 오류가 같은 재현 경로에서 사라지거나, cleanup-only benign case로 분리되어 test/log contract가 명확해진다.

### Non-Goals
- SIP timeline UI redesign
- 새로운 event type 추가
- registration/auth flow 변경
- hold/retrieve/transfer semantics 변경

### Open Questions
- 반복 `200 OK`의 근본 원인이 ACK 미전달인지, ACK는 도착했지만 UAS transaction/session 상태가 갱신되지 않는 것인지는 구현 조사로 확정한다.
- `Release succeeded`를 BYE write 완료로 볼지, remote 200 OK for BYE까지 포함한 완료로 볼지는 현재 command contract를 확인한 뒤 유지 또는 명확화한다.

### Suggested Validation
- `go test ./internal/engine -run 'Disconnected|Release|Answer|Connected' -count=1`
- `go test ./internal/engine -count=1`
- `manual: 기본 1000 -> 1001 call, 180, Answer, caller CONNECTED, callee Timeout 5s, callee Release, caller DISCONNECTED 시나리오를 실행해 timeout과 반복 200 OK가 재현되지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - SIP dialog/release lifecycle: `internal/engine/executor.go`, `internal/engine/instance_manager.go`
  - event emission and wait tests: `internal/engine/*_test.go`
  - timeline parser tests only if display duplication is parser-side
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
- Likely sequential dependencies:
  - first confirm whether ACK/dialog state or BYE event mapping is the root cause, then patch the responsible backend path, then add regression coverage for both disconnect completion and final response retransmission behavior.
