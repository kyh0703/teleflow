---
feature: builder-inline-incoming-input
status: plan_ready
created_at: 2026-03-31T09:14:00+09:00
---

# Builder Inline Incoming Input

## Goal

- `INCOMING` 이벤트의 번호 편집을 properties panel이 아니라 노드 카드 내부에서 직접 입력하는 방식으로 바꾼다.
- 이미 인라인 입력을 사용하는 `TIMEOUT` 이벤트와 동일한 상호작용 모델로 맞춰 event 편집 UX를 단순화한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-builder-inline-timeout-event.md`
  - `docs/v2/designs/2026-03-30-v2-builder-makecall-inline-input.md`
- Existing system facts:
  - 현재 `TIMEOUT`은 이미 `EventNode` 카드 안 인라인 input으로 편집되고 properties panel에서는 제외된다.
  - 현재 `INCOMING`만 `EventProperties` sidebar에서 `number`를 편집한다.
  - `INCOMING`의 `number`는 validation과 SIP instance assignment 추론에 직접 사용된다.
  - SIP Instance에서 `INCOMING`으로 연결할 때 DN을 자동 주입하는 로직이 이미 있다.
- User brief:
  - Incoming의 노드 프로퍼티를 없애고 번호를 노드에서 바로 입력받게 바꿔 달라.
  - Timeout도 노드 프로퍼티가 아니라 노드 안 입력 형식이 좋겠다.

## Plan Handoff

### Scope for Planning

- `INCOMING`을 inline event editor로 분류해 properties sidebar에서 제외한다.
- `EventNode`에서 `INCOMING` 전용 number input을 렌더하고 기존 `number` 필드에 직접 반영한다.
- `INCOMING`의 validation, SIP instance assignment, auto-fill 계약은 그대로 유지한다.
- `TIMEOUT`은 현재 인라인 입력 경로를 유지하고 회귀 테스트만 보강한다.

### Success Criteria

- `INCOMING` 노드를 선택해도 우측 properties panel이 열리지 않는다.
- `INCOMING` 노드 카드 안에서 번호를 직접 입력할 수 있고 수정값이 기존 `number` 필드에 반영된다.
- SIP Instance 연결 시 기존 DN auto-fill, validation, instance assignment 추론이 계속 동작한다.
- `TIMEOUT` 이벤트는 계속 properties panel 없이 노드 내부에서 timeout 값을 편집한다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- `DTMFReceived`, `HELD`, `RETRIEVED`, `TRANSFERRED`의 properties UI 제거
- event schema나 backend executor contract 변경
- `INCOMING` 번호 입력을 새 combobox/추천 UI로 확장하는 작업

### Open Questions

- 없음. `INCOMING`의 기존 `number` 필드를 그대로 노드 inline input에 연결하는 범위로 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/instance-assignment.test.ts`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`
  - related builder tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
- Likely sequential dependencies:
  - panel gating과 inline rendering 변경 후 테스트 기대값을 갱신하는 순서가 안전하다.
