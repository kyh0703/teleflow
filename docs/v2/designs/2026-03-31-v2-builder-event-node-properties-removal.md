---
feature: builder-event-node-properties-removal
status: plan_ready
created_at: 2026-03-31T11:16:41+09:00
---

# Builder Event Node Properties Removal

## Goal

- `TIMEOUT`을 제외한 event node는 별도 property 편집 없이 이벤트가 올 때까지 대기하는 모델로 정리한다.
- builder 우측 properties panel에서 event 전용 편집 UI를 제거해 command/sip instance와 역할을 분리한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v2/designs/2026-03-30-v2-builder-inline-timeout-event.md`
  - `docs/v2/designs/2026-03-31-v2-builder-inline-incoming-input.md`
- Existing system facts:
  - 현재 `TIMEOUT`은 node 내부 inline input으로 편집되고 properties panel에서는 제외된다.
  - 현재 `INCOMING`은 node 내부에서 `number`를 편집하고, 다른 일부 event는 properties panel에서 optional field를 편집한다.
  - `INCOMING.number`는 SIP instance 연결 시 자동 주입되며 validation과 instance assignment 추론에도 재사용된다.
- User brief:
  - 이벤트들은 `TIMEOUT` 빼고는 들어올 때까지 기다리는 방식이 맞아 보인다.
  - event node의 node properties를 모두 제거해 달라.

## Plan Handoff

### Scope for Planning

- event node는 우측 properties panel을 전부 열지 않는다.
- `EventNode`는 `TIMEOUT`만 inline editor를 유지하고, `INCOMING`을 포함한 나머지 event는 편집 input 없이 summary만 표시한다.
- 기존 event payload 필드와 backend contract는 유지한다. 이미 저장된 optional data는 read path에서 그대로 해석한다.

### Success Criteria

- 어떤 event node를 선택해도 builder 우측 properties panel이 열리지 않는다.
- `TIMEOUT`만 node 카드 안에서 timeout 값을 계속 수정할 수 있다.
- `INCOMING` node는 더 이상 inline input을 렌더하지 않는다.
- 관련 builder Vitest와 frontend build가 통과한다.

### Non-Goals

- backend executor의 event wait semantics 변경
- 기존 scenario JSON의 event payload scrub/migration
- command node properties 규칙 변경

### Open Questions

- 없음. 기존 payload 의미는 유지하고 UI 노출만 줄이는 범위로 처리한다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - related builder tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
- Likely sequential dependencies:
  - properties panel gating 변경 뒤 node rendering/test expectation을 맞추는 순서가 안전하다.
