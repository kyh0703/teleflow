# Builder Node Edge Context Delete Menu

## Goal
- scenario builder에서 node와 edge 우클릭 삭제를 같은 context menu 패턴으로 제공하고 기존 delete contract를 유지한다.

## Workspace
- Branch: feat/v2-builder-node-edge-context-delete-menu
- Base: main
- Isolation: required

## Task Graph
### Task T1
- Goal: builder에서 재사용할 최소 `context-menu` UI wrapper와 direct delete API를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/components/ui/context-menu.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-delete.ts`
- Read Context:
  - `frontend/src/components/ui/dropdown-menu.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-delete.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- Checks:
  - `cd frontend && npm test -- --runInBand src/features/scenario/builder/hooks/use-delete.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: node와 edge 우클릭에서 `Delete` context menu를 연결하고 existing delete UI/selection contract와 충돌하지 않게 정리한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-select.ts`
- Checks:
  - `cd frontend && npm test -- --runInBand src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Parallel-safe: no

### Task T3
- Goal: 전체 builder contract를 빌드 기준으로 재검증하고 우클릭 삭제의 수동 확인 기준을 남긴다.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-delete.test.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-06-v2-builder-node-edge-context-delete-menu.md`
- Checks:
  - `cd frontend && npm run build`
  - `manual: /flow/:id에서 node, edge 우클릭 시 Delete 메뉴가 보이고 대상 element만 삭제되는지 확인`
- Parallel-safe: no
