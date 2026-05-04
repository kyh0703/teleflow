# Execution Flow Clarity

## Goal
- Remove the redundant valid-state success copy and make scenario execution open into a flow-oriented view without changing validation rules or backend execution behavior.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-05-04-v3-execution-flow-clarity.md`
- `docs/v3/completed/auto-open-execution-footer-on-run.md`
- `docs/v3/completed/continuous-edge-flow-animation-during-execution.md`
- `docs/v3/completed/scenario-grouped-execution-timeline.md`
- `frontend/src/features/scenario/builder/hooks/use-validation.ts`
- `frontend/src/layouts/store/workspace-panel-store.ts`
- `frontend/src/layouts/flow-console-panel.tsx`
- `frontend/src/features/scenario/builder/components/canvas.tsx`
- `frontend/src/features/scenario/components/scenario-tree.tsx`

## Workspace
- Branch: fix/v3-execution-flow-clarity
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Task ID: `T1`
- Goal: suppress valid-state validation success copy and switch run entrypoints to an immediately visible flow-oriented execution view while preserving error validation and log/timeline access.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/hooks/use-validation.ts`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.test.tsx`
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/layouts/flow-console-panel.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-05-04-v3-execution-flow-clarity.md`
  - `frontend/src/layouts/flow-console-panel.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/lib/i18n/messages.ts`
- Checks:
  - cd frontend && npx vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/execution/components/execution-toolbar.test.tsx src/layouts/flow-console-panel.test.tsx
  - cd frontend && npm run build
  - manual: valid scenario run does not show 검증 통과 / 시나리오를 실행할 수 있습니다
  - manual: invalid scenario still shows blocking validation error copy
  - manual: starting from toolbar, canvas, and scenario tree opens the console on Timeline while Log remains one click away
- Parallel-safe: no

## Notes
- Keep the fix in frontend UI state and copy behavior. Do not modify validation rules or execution engine behavior.
- Prefer adding a dedicated workspace-panel action for showing the execution timeline over passing raw tab mutations from every run entrypoint.
