---
feature: ringing-command-and-alerted-event
status: plan_ready
created_at: 2026-04-13T18:30:00+09:00
---

# Ringing Command And Alerted Event

## Goal
- `INCOMING` 이후 pending inbound dialog에 대해 새 `Ringing` command로 provisional progress를 보낼 수 있게 하고, 기존 `RINGING` event는 `Alerted`로 이름을 바꿔 command/event 의미 충돌을 없앤다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/add-sip-respond-command.md`
  - `docs/v3/completed/response-code-command-autocomplete.md`
- Existing system facts:
  - 현재 inbound pre-answer 응답 command는 `Reject`만 있고 `400-699` failure response만 허용한다.
  - `Answer`는 `200 OK` answer path 전용이며 late offer에서도 local SDP answer를 붙여 confirmed dialog로 올린다.
  - `PlayAudio`는 answered dialog에서만 동작하며, pending inbound dialog에 `183 Session Progress + SDP`를 보내고 early media를 여는 경로는 없다.
  - frontend/backend contract에는 `RINGING` event가 그대로 노출되어 있고, command/event naming 충돌을 피하는 별도 용어가 없다.
- User brief:
  - `Incoming` 이후 `180`을 보내는 로직이 없다.
  - ringback/early media를 위한 새 command가 필요하다.
  - media file을 선택하면 `183`에 `SDP`까지 포함해 보내고 싶다.
  - naming은 command `Ringing`, event `Alerted`로 정리한다.

## Plan Handoff
### Scope for Planning
- backend command contract에 `Ringing`을 추가하고, event contract의 canonical 이름을 `Alerted`로 바꾼다.
- executor가 pending inbound `DialogServerSession`에 대해 `filePath` 유무에 따라 `180 Ringing` 또는 `183 Session Progress + SDP`를 보내도록 구현한다.
- `Ringing` command가 `183`를 보낸 뒤에는 dialog를 유지하고, media file이 있으면 early media playback이 가능하도록 pending inbound media path를 연결한다.
- frontend builder palette/node/properties/validation/backend-contract을 `Ringing` command와 `Alerted` event 이름으로 맞추고, `Ringing` command에서 optional media file 선택 UX를 제공한다.
- legacy `RINGING` event 저장값이 있으면 load/validation/runtime에서 `Alerted`로 안전하게 정규화할지 여부를 최소 범위로 함께 정리한다.

### Success Criteria
- 시나리오에서 `Ringing` command node를 배치할 수 있고 optional media file path를 저장할 수 있다.
- `INCOMING -> Ringing`은 pending inbound dialog에 `180 Ringing`을 보내고 dialog를 유지한다.
- `INCOMING -> Ringing(filePath=...)`은 `183 Session Progress`와 local SDP를 보내고 early media 재생을 시작한다.
- 기존 `RINGING` event는 builder/runtime에서 `Alerted` 이름으로 노출되고 command `Ringing`과 혼동되지 않는다.
- `Reject`, `Answer`, `Release`, `PlayAudio`의 기존 의미는 유지된다.

### Non-Goals
- outbound early dialog 상태기계 추가
- custom SIP provisional code/body/header 편집기 추가
- full ringback tone generation without media file

### Open Questions
- 없음. 이번 slice는 `Ringing`의 동작을 `no media => 180`, `media selected => 183 + SDP + early media`로 고정한다.

### Suggested Validation
- `go test ./internal/engine ./internal/binding -count=1`
- `cd frontend && npx vitest run src/features/scenario/builder/lib/backend-contract.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx`
- `cd frontend && npm run build`
- manual: `INCOMING -> Ringing -> Answer`에서 `180` 뒤 `200 OK`가 이어지는지 확인
- manual: `INCOMING -> Ringing(file)`에서 `183 + SDP` 후 early media가 재생되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/types.go`
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/*_test.go`
  - `internal/pkg/eventhandler/*`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/*.ts`
  - `frontend/src/features/scenario/builder/components/**/*.tsx`
  - `frontend/src/features/scenario/builder/**/*.test.ts*`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/types.go`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - backend에서 `Ringing`/`Alerted` canonical names와 pending inbound media semantics를 먼저 고정해야 frontend validation/UX가 안전하게 맞는다.
  - `183 + SDP`와 early media playback 경로가 정해진 뒤 node summary/properties 설명을 맞춘다.
