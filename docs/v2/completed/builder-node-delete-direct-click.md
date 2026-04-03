# Builder Node Delete Direct Click

## Goal
- node header `X` 버튼이 선택 상태에 묶이지 않고 해당 node를 직접 삭제하도록 바꾸고, 관련 회귀 테스트로 동작을 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-03-v2-builder-node-delete-direct-click.md`
- `docs/v2/designs/2026-04-02-v2-builder-node-delete-x-icon.md`

## Workspace
- Branch: feat/v2-builder-node-delete-direct-click
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: node별 direct delete action을 추가하고 header button, 삭제 hook, 관련 테스트를 함께 맞춘다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/hooks/use-delete.ts`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-delete.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-select.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `docs/v2/designs/2026-04-03-v2-builder-node-delete-direct-click.md`
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/hooks/use-delete.test.tsx
  - cd frontend && npm run build
- Parallel-safe: no

## Notes
- keyboard delete와 selected-elements delete contract는 유지하고, header button에서만 특정 node id 기반 직접 삭제 경로를 추가하는 최소 변경을 우선한다.
