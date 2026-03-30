---
feature: builder-makecall-inline-input
status: plan_ready
created_at: 2026-03-30T09:30:51+09:00
---

# Builder MakeCall Inline Input

## Goal

- `MakeCall` 노드의 번호 입력을 properties panel이 아니라 노드 카드 내부에서 직접 편집하게 바꾼다.
- `MakeCall` 노드를 React Flow computing flows 예제의 입력형 노드처럼 inline input을 가진 형태로 단순화한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md`
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
- Existing system facts:
  - 현재 builder의 command 노드는 모두 `command` 타입과 `CommandNode` 컴포넌트를 공유한다.
  - `MakeCall`의 번호 편집은 현재 properties panel의 `CommandProperties` 안에서 수행된다.
  - builder 우측 properties sidebar 노출 여부는 `nodeHasPropertiesPanel()`가 결정한다.
  - React Flow 공식 computing flows 예제는 커스텀 노드 내부에 직접 input을 두고 `nodrag` 입력으로 값을 편집하는 흐름을 보여준다.
- User brief:
  - `makeCall` 노드 프로퍼티 속성 없애주고 https://reactflow.dev/examples/interaction/computing-flows 여기에 보인 노드처럼 Input노드로 변경해야돼

## Plan Handoff

### Scope for Planning

- `MakeCall`은 더 이상 properties panel을 사용하지 않게 sidebar 조건을 조정한다.
- `CommandNode`에서 `MakeCall`일 때 번호 입력용 inline input UI를 렌더한다.
- inline input은 기존 number-first 계약을 그대로 사용하고 legacy target 필드를 정리하는 기존 normalization 경로를 재사용한다.
- `MakeCall` 전용 UI 변경을 검증하는 테스트를 추가하거나 갱신한다.

### Success Criteria

- `MakeCall` 노드를 선택해도 우측 properties panel이 열리지 않는다.
- `MakeCall` 노드 카드 안에서 번호를 직접 입력할 수 있다.
- inline input 수정은 기존 `number` 필드에 반영되고 legacy `targetUri/targetUser/targetHost`를 정리한다.
- 다른 command 노드의 properties panel 동작은 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- `BlindTransfer`까지 inline input으로 바꾸기
- command/event 전체 노드 레이아웃 재설계
- backend command contract 변경

### Open Questions

- 없음. 이번 범위는 `MakeCall` 전용 inline input 전환으로 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
- `cd frontend && npm run build`
