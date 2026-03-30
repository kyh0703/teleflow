---
feature: builder-inline-timeout-event
status: plan_ready
created_at: 2026-03-30T10:36:30+09:00
---

# Builder Inline Timeout Event

## Goal

- 기존 `TIMEOUT` 이벤트를 별도 properties panel 없이 이벤트 노드 카드 안에서 직접 밀리초 값을 편집하는 방식으로 바꾼다.
- 새 `Sleep` command를 추가하지 않고, 이미 있는 `TIMEOUT` 이벤트의 의미와 실행 계약을 그대로 재사용한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-builder-makecall-inline-input.md`
- Existing system facts:
  - 현재 `TIMEOUT`은 event palette에 있는 기존 이벤트이며, backend에서는 `time.After(timeout)` 기반 단순 대기로 실행된다.
  - 현재 builder에서는 `TIMEOUT` 값을 `EventProperties` sidebar에서만 편집할 수 있다.
  - builder 우측 properties sidebar 노출 여부는 shared helper와 selected node 타입에 의해 결정된다.
  - `MakeCall`은 이미 inline input 패턴을 사용하고 있어, `TIMEOUT`도 같은 흐름으로 맞출 수 있다.
- User brief:
  - 새 `Sleep` command 대신 기존 `TIMEOUT` 이벤트를 쓰고, 노드 inline 입력 방식으로 바꾸자.

## Plan Handoff

### Scope for Planning

- `TIMEOUT` 이벤트는 더 이상 properties sidebar를 열지 않도록 gating을 조정한다.
- `EventNode`에서 `TIMEOUT` 전용 millisecond input을 렌더해 카드 안에서 직접 편집할 수 있게 한다.
- `TIMEOUT`의 기존 schema (`timeout`)와 backend 실행 의미는 그대로 유지한다.
- `TIMEOUT` 전용 properties form 경로를 제거하고 관련 builder 테스트를 갱신한다.

### Success Criteria

- `TIMEOUT` 이벤트를 선택해도 우측 properties panel이 열리지 않는다.
- `TIMEOUT` 이벤트 카드 안에 millisecond input이 보이고 값 수정이 `timeout` 필드에 반영된다.
- 기존 `TIMEOUT` validation과 backend delay 실행 동작은 그대로 유지된다.
- `INCOMING`, `DTMFReceived`, `HELD`, `RETRIEVED`, `TRANSFERRED` 등 다른 이벤트의 properties UI는 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- 새 `Sleep` command 추가
- `TIMEOUT` 이벤트의 backend contract, graph schema, 실행 의미 변경
- 다른 event 노드까지 inline editor로 확장

### Open Questions

- 없음. 이번 범위는 기존 `TIMEOUT` 이벤트의 편집 UX 전환만 다룬다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `cd frontend && npm run build`
