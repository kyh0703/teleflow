# SIP Instance Progress Animations

## Goal
- `/flow` builder에서 SIP Instance 체인별 실행 진행 위치를 edge animation과 instance 상태로 보여 주는 단일 vertical slice를 구현한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-sip-instance-progress-animations.md`
- `docs/v2/designs/2026-03-31-v2-flow-run-status-subscription.md`

## Workspace
- Branch: feat/v2-sip-instance-progress-animations
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: node-state 기반 progress animation과 SIP Instance별 실행 상태 파생 로직을 구현한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/edges/branch-edge.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow에서 2개 이상 SIP Instance 시나리오 실행 시 체인별 edge progress와 instance 상태가 구분되는지 확인`
- Parallel-safe: no

## Notes
- backend payload는 늘리지 않고 현재 frontend가 가진 `nodeStates`, graph edges, instance assignment만으로 진행 상태를 파생하는 방향을 우선 적용한다.
