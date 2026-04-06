# Builder Node Header Delete Removal

## Goal
- builder node header의 delete button을 제거하고 context menu 기반 삭제 contract만 남긴다.

## Workspace
- Branch: feat/v2-builder-node-header-delete-removal
- Base: main
- Isolation: required

## Task Graph
### Task T1
- Goal: `NodeShell` header에서 delete button을 제거하고 context menu 삭제 경로만 유지한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/builder-delete-context-menu.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-delete.ts`
- Checks:
  - `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: node-shell 테스트 contract와 builder build를 새 delete affordance 기준으로 재검증한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-06-v2-builder-node-header-delete-removal.md`
- Checks:
  - `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow/:id에서 node header에 삭제 버튼이 보이지 않고 우클릭 Delete로만 삭제되는지 확인`
- Parallel-safe: no
