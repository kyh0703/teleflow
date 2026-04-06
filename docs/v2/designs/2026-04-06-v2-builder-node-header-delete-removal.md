---
feature: builder-node-header-delete-removal
status: plan_ready
created_at: 2026-04-06T10:00:00+09:00
---

# Builder Node Header Delete Removal

## Goal

- builder node header의 X 삭제 버튼을 제거하고, node 삭제 진입점을 context menu로 단일화한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-06-v2-builder-node-edge-context-delete-menu.md`
- Existing system facts:
  - 현재 node/edge 우클릭 삭제는 `BuilderDeleteContextMenu`로 이미 제공된다.
  - node header에는 기존 X 버튼이 아직 남아 있어 삭제 진입점이 2개다.
  - edge는 header 버튼이 없고 context menu만 삭제 affordance로 남아 있다.
- User brief:
  - header에 있는 삭제 버튼은 더 이상 필요 없어 보인다.
  - context menu로 삭제할 수 있으니 node header의 삭제 버튼을 없애 달라.

## Plan Handoff
### Scope for Planning
- `NodeShell` header에서 X delete button을 제거한다.
- node 삭제는 context menu와 keyboard delete contract만 남긴다.
- 관련 테스트 expectation을 새 contract에 맞게 정리한다.

### Success Criteria
- node header에 delete button이 더 이상 렌더되지 않는다.
- node context menu delete는 그대로 동작한다.
- keyboard delete와 edge context menu delete 동작은 유지된다.
- 관련 테스트와 `cd frontend && npm run build`가 통과한다.

### Non-Goals
- context menu action 추가
- edge UI 구조 변경
- delete confirmation modal 추가

### Open Questions
- 없음

### Suggested Validation
- `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow/:id에서 node header에 삭제 버튼이 보이지 않고 우클릭 Delete로만 삭제되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Likely sequential dependencies:
  - component에서 button 제거 후 테스트 contract를 같은 커밋에서 갱신하는 순서가 안전하다.
