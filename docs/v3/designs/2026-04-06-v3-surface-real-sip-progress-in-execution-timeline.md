---
feature: surface-real-sip-progress-in-execution-timeline
status: plan_ready
created_at: 2026-04-06T17:30:00+09:00
---

# Surface Real SIP Progress In Execution Timeline

## Goal

- execution timeline이 executor가 만든 요약 `INVITE` 행만 그리지 않고, 실제 on-wire SIP 진행 메시지 기준으로 `INVITE`, `100 Trying`, `180 Ringing`, `200 OK`, `ACK` 같은 call setup 흐름을 보여주게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
- Existing system facts:
  - 현재 timeline은 `scenario:action-log` payload 중 `sipMessage`가 붙은 row만 소비한다.
  - backend는 실제 SIP transport trace를 execution event로 surface하지 않고, `executeMakeCall`, `executeAnswer`, `executeIncoming`, `executeRinging` 같은 executor 흐름에서 수동으로 `WithSIPMessage(...)`를 넣는다.
  - 이 수동 payload는 실제 SIP packet trace가 아니라 semantic summary라서 `MakeCall succeeded`가 `INVITE 200`처럼 보이거나, incoming 수신이 `INVITE <-` 한 줄로만 표현된다.
  - `sipgo` transport는 `SIPDebugTracer`로 read/write raw SIP bytes를 둘 다 surface할 수 있고, parser로 실제 request/response를 복원할 수 있다.
- User brief:
  - execution timeline에서 `ACK`, `200 OK`, `100 Trying` 같은 실제 SIP 진행 포인트가 보여야 한다.
  - 현재 보이는 `INVITE <-`만으로는 ladder가 실제 SIP 흐름처럼 읽히지 않는다.

## Plan Handoff
### Scope for Planning
- backend에 실제 SIP transport read/write를 execution action-log payload로 변환하는 최소 trace adapter를 추가한다.
- local bind port 또는 instance mapping으로 traced SIP message를 어떤 SIP instance lane에 올릴지 결정한다.
- timeline/log rendering contract를 확장해 response는 `100 Trying`, `200 OK`처럼 읽히고 request는 `INVITE`, `ACK`, `BYE`처럼 읽히게 만든다.
- call setup 구간에서 실제 trace와 중복되거나 오해를 만드는 fake `WithSIPMessage` payload는 제거하거나 plain action log로 낮춘다.

### Success Criteria
- 통화 시도 후 execution timeline에서 실제 SIP 진행 순서에 맞는 `INVITE`, `100 Trying`, `180 Ringing`, `200 OK`, `ACK`가 보인다.
- response row는 method 대신 status line 기준으로 읽히고, request row는 method 기준으로 읽힌다.
- 기존 action log 메시지(`MakeCall succeeded`, `Answer succeeded` 등)는 유지되더라도 timeline에서 실제 SIP trace를 왜곡하지 않는다.
- backend/unit 및 frontend tests가 새로운 payload contract를 검증한다.

### Non-Goals
- SIP packet payload 전체(raw SIP text) 전문 표시
- registration, auth challenge, media negotiation 전체를 별도 프로토콜 inspector처럼 재구성하는 일
- execution timeline의 전체 레이아웃 재설계
- PBX routing, dialog state machine, call control 동작 변경

### Open Questions
- 없음. 이 slice는 execution console의 SIP trace surface만 다루고, protocol capture 저장이나 다운로드는 다루지 않는다.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-log.test.tsx src/features/execution/components/execution-timeline.test.tsx`
- `manual: /flow/:id 실행 후 timeline에 INVITE -> 100 Trying -> 180 Ringing -> 200 OK -> ACK가 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/events.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/executor.go`
  - `internal/engine/*_test.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `internal/engine/events.go`
  - `internal/engine/instance_manager.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
- Likely sequential dependencies:
  - backend SIP trace payload contract를 먼저 고정한 뒤 frontend rendering/test를 맞추는 순서가 안전하다.
