# Continuous Edge Flow Animation During Execution

## Goal
- scenario 실행 중 running node의 incoming edge가 one-shot dot이 아니라 계속 흐르는 stream animation으로 보이게 만들고, 완료/중지 시 즉시 정리되도록 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-continuous-edge-flow-animation-during-execution.md`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/scenario/builder/components/canvas.tsx`
- `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
- `frontend/src/features/scenario/builder/lib/execution-progress.ts`

## Workspace
- Branch: feat/v3-continuous-edge-flow-animation-during-execution
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Task ID: `T1`
- Goal: execution edge visual state를 running 동안 유지되는 stream contract로 바꾸고, branch edge renderer와 tests를 그 계약에 맞춰 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-continuous-edge-flow-animation-during-execution.md`
  - `frontend/src/features/scenario/builder/lib/execution-progress.ts`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/scenario/builder/edges/branch-edge.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - `cd frontend && npm run build`
  - `manual: scenario 실행 중 active edge가 계속 흐르고 완료/중지 후 정지하는지 확인`
- Parallel-safe: no

## Notes
- 구현은 primary repo root에서 시작하지 않고, `exec-plan`이 준비한 linked worktree 안에서만 진행한다.
- edge base color는 유지하고 motion만 강화하는 slice로 제한한다.
