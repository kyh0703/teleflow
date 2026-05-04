# Running Flow Visibility

## Goal
- 실행 중인 scenario에서 현재 running node가 canvas 상에서 즉시 식별되도록 node-level active visual을 추가한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-04-v3-running-flow-visibility.md
- docs/v3/designs/2026-04-08-v3-continuous-edge-flow-animation-during-execution.md
- frontend/src/features/scenario/builder/components/canvas.tsx
- frontend/src/features/scenario/builder/components/nodes
- frontend/src/features/execution/store/execution-store.ts

## Workspace
- Branch: fix/v3-running-flow-visibility
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: execution node state를 builder node renderer에 전달하고 running node에 명확한 accent border/glow visual을 적용한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/components/canvas.tsx
  - frontend/src/features/scenario/builder/components/canvas.test.tsx
  - frontend/src/features/scenario/builder/components/nodes
- Read Context:
  - docs/v3/designs/2026-05-04-v3-running-flow-visibility.md
  - docs/v3/designs/2026-04-08-v3-continuous-edge-flow-animation-during-execution.md
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/scenario/builder/edges/branch-edge.tsx
- Checks:
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes`
  - `npm --prefix frontend exec vitest run -- --root frontend`
  - `npm --prefix frontend run build`
  - manual: dark theme에서 scenario 실행 시 running node가 accent border/glow로 즉시 구분되는지 확인
- Parallel-safe: no

## Notes
- 기존 edge stream animation은 유지한다.
- 이번 plan은 current/running node visibility 보강만 다루며 backend execution event contract는 변경하지 않는다.
