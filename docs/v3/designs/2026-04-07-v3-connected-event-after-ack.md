---
feature: connected-event-after-ack
status: plan_ready
created_at: 2026-04-07T14:22:55+09:00
---

# Connected Event After ACK

## Goal

- `RINGING`만으로는 180 이후 실제 통화 연결 성립을 확인할 수 없으므로, ACK까지 왕복이 끝나 실제 connected 상태를 기다리는 `CONNECTED` event를 시나리오에서 사용할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
  - `docs/v3/designs/2026-04-07-v3-timeline-pbx-hop-and-clear-sip-statuses.md`
- Existing system facts:
  - backend event contract는 현재 `INCOMING`, `DISCONNECTED`, `RINGING`, `TIMEOUT`, `HELD`, `RETRIEVED`, `TRANSFERRED`, `DTMFReceived`만 지원하고 `CONNECTED`는 없다.
  - `internal/engine/executor.go`의 `executeRinging`은 실제 SIP 대기가 아니라 "auto-completed in local mode"로 즉시 성공한다.
  - `internal/engine/instance_manager.go`는 SIP trace에서 `INVITE`, `ACK`, `BYE`, `REFER`, `NOTIFY`, `INFO`, `UPDATE`, `PRACK`와 관련 response를 이미 파싱할 수 있다.
  - frontend scenario builder는 backend-supported event 목록과 별도로 `EVENT_TYPES`, event label, palette/node UI에서 허용 이벤트를 하드코딩한다.
- User brief:
  - "우리 기대 이벤트중에 Ringing은 있는데 ACK까지 받고 연결되는거 확인할 방법이 없네 connected라는 이벤트가 있어야될것같아"

## Plan Handoff
### Scope for Planning
- backend SIP event contract에 `CONNECTED`를 추가하고 parser/validator/binding이 동일 이름을 허용하게 만든다.
- outbound/inbound call setup에서 "실제 연결 성립"을 의미하는 최소 기준을 정하고, 그 시점에 `CONNECTED` event를 event bus로 발행한다.
- event executor가 `CONNECTED`를 실제 대기 대상으로 처리하고 timeout/failure semantics를 기존 event와 맞춘다.
- frontend builder가 `CONNECTED`를 event node로 표시하고 저장/검증/라벨링에서 일관되게 다루도록 맞춘다.
- regression test를 추가해 scenario parsing, supported events, event wait path, builder contract가 `CONNECTED`를 빠뜨리지 않도록 막는다.

### Success Criteria
- 시나리오에서 `CONNECTED` event node를 배치하고 저장한 뒤 backend parse/validation이 실패하지 않는다.
- `CONNECTED` event는 `RINGING`처럼 즉시 통과하지 않고, 실제 연결 성립 신호가 올 때까지 기다린다.
- call setup이 완료된 시나리오에서 `CONNECTED` event가 성공으로 진행되고, 신호가 오지 않으면 timeout/failure branch로 빠진다.
- frontend palette, node label, backend contract fetch 결과에서 `CONNECTED`가 일관되게 노출된다.

### Non-Goals
- execution timeline에 payload에 없는 SIP 메시지를 합성해서 보여주는 작업
- media negotiation, hold/retrieve, transfer 같은 다른 event semantics 재정의
- call-connected 이후 추가 상태들(`EARLY_MEDIA`, `ANSWERED_REMOTE` 등)까지 한 번에 확장하는 작업

### Open Questions
- `CONNECTED` 발행 기준은 한 번 정해야 한다. 보수적으로는 "200 OK 이후 ACK 관측 완료"를 기준으로 두고, 구현 중 diago/dialog lifecycle에서 더 신뢰도 높은 connected hook이 있으면 그 근거를 남기고 대체한다.

### Suggested Validation
- `go test ./internal/engine ./internal/binding -count=1`
- `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/backend-contract.test.ts`
- `manual: 발신 SIP -> 수신 SIP 시나리오에서 RINGING 뒤 CONNECTED event가 ACK 이후 통과하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/pkg/eventhandler/types.go`
  - `internal/engine/types.go`
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/*_test.go`
  - `internal/binding/engine_binding.go`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/event-label.ts`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/**/*.test.ts*`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/types.go`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - backend에서 `CONNECTED` contract와 emit 기준을 먼저 고정해야 frontend exposure와 테스트 기대값을 안전하게 맞출 수 있다.
