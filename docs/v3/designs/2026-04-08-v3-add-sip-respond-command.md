---
feature: add-sip-respond-command
status: plan_ready
created_at: 2026-04-08T23:35:00+09:00
---

# Add SIP Respond Command

## Goal
- `INCOMING` 이후 pending inbound dialog에 provisional/final SIP response code를 보낼 수 있는 전용 `Respond` command를 추가해, `Answer`만으로는 표현할 수 없는 ringing/busy/decline 시나리오를 builder에서 직접 구성할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/keep-incoming-dialog-open-until-answer.md`
  - `docs/v3/completed/connected-event-after-ack.md`
- Existing system facts:
  - `internal/engine/types.go`와 `frontend/src/features/scenario/builder/types/scenario.ts`는 `Answer`, `Release` 등만 command contract로 노출하고 `Respond` 계열 command는 없다.
  - `internal/engine/graph.go`와 frontend builder model에는 SIP response code를 저장할 필드가 없다.
  - `internal/engine/executor.go`의 `executeIncoming`은 `INCOMING` 수신 후 `*diago.DialogServerSession`을 session store에 보관하고, `executeAnswer`는 그 dialog를 `200 OK` answer path로만 소비한다.
  - `diago v0.28.0`의 `DialogServerSession`은 `Respond(statusCode, reason, body)` API를 제공하고, `Hangup()`은 confirmed 이전에는 `480 Temporarly unavailable`, confirmed 이후에는 `BYE`를 보낸다.
  - 현재 `MakeCall` 경로는 `diago.Diago.Invite()`를 사용해 final answer와 ACK 이후에만 client dialog를 얻으므로, outbound early dialog에서 `CANCEL`을 제어하는 별도 UX는 아직 노출되지 않는다.
- User brief:
  - `Release` 하나로는 SIP에서 연결 전/후 의미가 섞여 보인다.
  - `INCOMING` 다음에 response code를 줄 수 있는 전용 command가 필요하다.

## Plan Handoff
### Scope for Planning
- backend command contract에 `Respond`를 추가하고, scenario parser가 response code field를 저장/검증하도록 확장한다.
- executor가 pending inbound `DialogServerSession`에 대해 provisional(1xx)과 final non-2xx response를 보내도록 구현하고, final response 이후 session cleanup semantics를 고정한다.
- frontend builder palette/node/properties/validation/backend-contract 검증에 `Respond`와 response code 편집 UX를 추가한다.
- 필요 시 `Release`/action log가 unconfirmed inbound dialog를 항상 `BYE`처럼 보이게 하는 부분을 최소 범위로 정리해 실제 SIP 동작과 맞춘다.

### Success Criteria
- 시나리오에서 `Respond` command node를 배치하고 response code를 저장한 뒤 backend parse/validation이 실패하지 않는다.
- `INCOMING -> Respond(180)` 시나리오가 pending inbound dialog에 `180 Ringing`을 보내고 dialog를 계속 유지해 후속 `Answer` 또는 다른 response가 가능하다.
- `INCOMING -> Respond(486)` 같은 final reject 시나리오가 configured status를 보내고 해당 dialog를 종료/정리한다.
- `Answer`는 계속 `200 OK` answer path 전용으로 유지되고, `Respond`는 provisional 또는 non-2xx final response 범위만 담당한다.
- frontend/backend supported command contract와 관련 regression test가 모두 `Respond`를 포함하도록 고정된다.

### Non-Goals
- outbound early INVITE를 별도 상태로 노출해 `CANCEL`을 직접 제어하는 async calling model 추가
- custom SIP header/body 편집기 추가
- `Answer`, `Release`, `CONNECTED` 등 기존 command/event의 전체 상태기계를 재설계하는 작업

### Open Questions
- 없음. 이번 slice는 `Respond`를 inbound pre-answer response command로 추가하는 최소 범위로 닫는다.

### Suggested Validation
- `go test ./internal/engine ./internal/binding -count=1`
- `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/backend-contract.test.ts`
- manual: `INCOMING -> Respond(180) -> Answer`에서 `180 Ringing` 뒤 `200 OK` answer가 이어지는지 확인
- manual: `INCOMING -> Respond(486)`에서 configured reject code가 나가고 dialog가 종료되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/types.go`
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/*_test.go`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/*.tsx`
  - `frontend/src/features/scenario/builder/**/*.test.ts*`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `internal/engine/executor.go`
  - `docs/ARCHITECTURE.md`
  - `README.md`
- Likely sequential dependencies:
  - `Respond` command name, allowed response-code range, cleanup semantics를 backend에서 먼저 고정해야 frontend validation/UX가 안전하게 맞는다.
  - 구현 후 docs/README contract 반영은 마지막에 정리한다.
