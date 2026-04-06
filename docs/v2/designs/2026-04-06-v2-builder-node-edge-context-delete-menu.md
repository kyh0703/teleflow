---
feature: builder-node-edge-context-delete-menu
status: plan_ready
created_at: 2026-04-06T09:48:00+09:00
---

# Builder Node Edge Context Delete Menu

## Goal

- scenario builder에서 노드와 엣지를 우클릭했을 때 동일한 context menu를 열고, 최소 액션으로 `Delete`만 제공한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 노드는 `node-shell.tsx`의 헤더 X 버튼으로 직접 삭제할 수 있다.
  - 현재 선택 삭제는 `useDelete` -> `removeSelectedElements()` 경로로 이미 존재한다.
  - 엣지는 별도 delete affordance가 없고 selection + keyboard delete에만 의존한다.
  - `dropdown-menu`는 이미 있으나 `context-menu` UI wrapper는 아직 없다.
  - `removeNode()`는 연결된 edge까지 함께 지우고, `removeSelectedElements()`는 선택된 node/edge를 함께 지운다.
- User brief:
  - shadcn context menu를 넣고 싶다.
  - 기능은 많지 않아도 되고, 우선 `삭제`만 있으면 된다.
  - 노드와 엣지 둘 다 같은 패턴으로 들어가는 방향이 맞는지 검토해 달라.

## Plan Handoff
### Scope for Planning
- builder 공용 `context-menu` UI wrapper를 추가한다.
- 노드 우클릭 시 `Delete` 메뉴를 띄우고 현재 노드를 삭제한다.
- 엣지 우클릭 시 `Delete` 메뉴를 띄우고 현재 엣지를 삭제한다.
- 우클릭 대상이 selection과 엇갈릴 때도 사용자가 클릭한 node/edge가 삭제 대상으로 우선되도록 contract를 정리한다.
- 기존 keyboard delete와 node header delete button은 유지한다.

### Success Criteria
- node 우클릭 시 context menu가 열리고 `Delete` 선택으로 해당 node가 삭제된다.
- edge 우클릭 시 context menu가 열리고 `Delete` 선택으로 해당 edge가 삭제된다.
- 기존 node header delete button과 keyboard delete 동작은 유지된다.
- `cd frontend && npm run build`와 관련 테스트가 통과한다.

### Non-Goals
- rename, duplicate, copy/paste 같은 추가 context action
- pane/background context menu
- delete confirmation modal 추가
- node header의 기존 delete button 제거

### Open Questions
- 없음. 현재 범위는 `Delete` 단일 액션으로 고정하면 한 plan으로 닫을 수 있다.

### Suggested Validation
- `cd frontend && npm test -- --runInBand src/features/scenario/builder/hooks/use-delete.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow/:id에서 node, edge 우클릭 시 Delete 메뉴가 보이고 대상 element만 삭제되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/components/ui/context-menu.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-delete.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - builder 관련 테스트 파일
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/hooks/use-delete.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Likely sequential dependencies:
  - 공용 context-menu wrapper와 delete API를 먼저 만든 뒤 node/edge integration과 테스트를 맞추는 순서가 안전하다.
