# Auto Open Execution Footer On Run

## Goal
- footer console이 닫힌 상태에서 scenario 실행을 시작하면 console이 즉시 열리고 `Log` tab이 보여, 사용자가 추가 클릭 없이 실시간 execution log를 볼 수 있는 최소 vertical slice를 구현하고 검증한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-auto-open-execution-footer-on-run.md`
- `frontend/src/layouts/store/workspace-panel-store.ts`
- `frontend/src/features/execution/components/execution-toolbar.tsx`
- `frontend/src/features/scenario/builder/components/canvas.tsx`
- `frontend/src/features/scenario/components/scenario-tree.tsx`

## Workspace
- Branch: feat/v3-auto-open-execution-footer-on-run
- Base: main
- Isolation: required
- Created by: `exec-plan` via `git-worktree`

## Task Graph
### Task T1
- Goal: run 시작 시 shared footer console을 `Log` tab과 함께 자동으로 여는 계약을 고정하고, 세 run entrypoint와 관련 tests를 같은 방식으로 맞춘다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-auto-open-execution-footer-on-run.md`
  - `frontend/src/layouts/flow-console-panel.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
  - `manual: footer를 닫은 상태에서 /flow/:id 상단 Run, canvas Run, scenario tree Run을 눌렀을 때 footer가 열리고 Log tab이 보이는지 확인`
- Parallel-safe: no

## Notes
- 이번 feature는 shared store와 run entrypoint가 같은 UX 계약을 공유하므로 단일 task로 유지한다.
