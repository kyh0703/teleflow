---
feature: sip-instance-register-runtime-sync
status: plan_ready
created_at: 2026-04-09T15:20:00+09:00
---

# SIP Instance Register Runtime Sync

## Goal

- SIP Instance 노드가 실제 register runtime 진행 상태를 하위 체인 실패와 분리해서 보여주고, 실행 시작 시 UI가 `register -> command/event` 순서를 backend와 같은 순서로 반영하게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/track-register-messages-in-execution-log.md`
  - `docs/v3/completed/surface-real-sip-progress-in-execution-timeline.md`
  - `docs/v3/completed/timeline-preserve-sip-order.md`
- Existing system facts:
  - `internal/engine/engine.go`는 instance registration을 완료한 뒤에 `scenario:started`를 emit하고 start node 실행을 시작한다.
  - `internal/engine/events.go`와 `internal/engine/executor.go`의 runtime state emit은 command/event 노드에만 존재하고, SIP Instance 노드 자체의 runtime state payload는 없다.
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`는 SIP Instance 노드 상태를 별도 runtime source가 아니라 descendant node state 집계로 계산한다.
  - `frontend/src/features/scenario/builder/lib/execution-progress.ts`는 인스턴스에 할당된 하위 노드 중 하나라도 `failed`면 SIP Instance 전체를 `failed`로 표시한다.
  - 현재 UI에서는 register 성공이 action log/SIP trace에는 보이지만, SIP Instance 노드에는 별도 success/running surface가 없어서 downstream failure와 register 상태가 섞여 보인다.
  - edge animation과 실행 강조는 `frontend/src/features/execution/store/execution-store.ts`의 node state 기반이라 register 단계는 builder canvas에서 시각화되지 않는다.
- User brief:
  - 로그상으로는 register가 성공했는데 SIP Instance 노드가 실패처럼 보여 혼란스럽다.
  - 실행 순서는 register가 먼저 끝난 뒤 MakeCall이 보여야 하는데, 현재 화면은 그 순서가 맞지 않는 것처럼 보인다.

## Plan Handoff
### Scope for Planning
- backend에서 SIP Instance runtime lifecycle을 최소 payload로 surface한다.
- frontend execution store에 SIP Instance runtime 상태를 별도 source of truth로 추가한다.
- SIP Instance 노드가 descendant chain aggregate와 register runtime을 분리해서 렌더링하도록 바꾼다.
- register-enabled 시나리오에서 builder canvas가 `registering` 상태를 먼저 보여주고, register 완료 후 command/event 진행이 이어지는 흐름으로 보이게 만든다.
- downstream node failure가 생겨도 SIP Instance 노드가 곧바로 “register 실패”처럼 보이지 않도록 status/badge 규칙을 정리한다.
- 관련 frontend/backend regression test를 추가해 runtime sync 계약을 고정한다.

### Success Criteria
- register-enabled scenario 실행 시 SIP Instance 노드가 command/event 노드보다 먼저 register 진행 상태를 보여준다.
- `REGISTER 200 OK` 후에는 SIP Instance 노드에서 register 성공이 확인 가능하고, 이후 downstream failure가 나더라도 register 자체가 실패한 것처럼 보이지 않는다.
- 실제 register failure가 발생하면 SIP Instance 노드와 실행 상태가 그 실패를 직접 반영한다.
- register를 사용하지 않는 SIP Instance 노드의 기존 실행 동작은 깨지지 않는다.
- backend와 frontend 테스트가 새로운 instance runtime sync 계약을 검증한다.

### Non-Goals
- execution timeline 전체를 다시 설계하는 작업
- cleanup unregister 404 semantics 자체를 변경하는 작업
- command/event 노드의 기존 failure semantics를 전면 재정의하는 작업
- builder UI 전반의 시각 리디자인

### Open Questions
- 없음. 현재 user report와 기존 runtime 구조만으로 최소 vertical slice를 정의할 수 있다.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `cd frontend && npm run build`
- `manual: register-enabled scenario 실행 시 SIP Instance 노드가 먼저 registering/registered 상태를 보이고, 이후 MakeCall이 진행되는지 확인`
- `manual: register 성공 후 downstream DISCONNECTED timeout이 나더라도 SIP Instance 노드가 register failure처럼 보이지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/events.go`
  - `internal/engine/engine.go`
  - `internal/engine/*_test.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/lib/execution-progress.ts`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - related frontend tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/lib/execution-progress.ts`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `internal/engine/engine.go`
- Likely sequential dependencies:
  - backend instance runtime event contract를 먼저 고정한 뒤 frontend store와 SIP Instance 노드 렌더링을 맞추는 순서가 안전하다.
