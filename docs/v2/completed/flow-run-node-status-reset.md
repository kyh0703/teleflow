# Flow Run Node Status Reset

## Goal
- `/flow` builder에서 실행 중에는 노드 상태를 보여주되, 실행이 끝난 뒤 이전 run의 `Issue` 강조가 남지 않도록 상태 초기화 흐름을 정리한 single vertical slice를 구현한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-flow-run-node-status-reset.md`
- `docs/v2/designs/2026-03-31-v2-flow-run-status-subscription.md`

## Workspace
- Branch: feat/v2-flow-run-node-status-reset
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: execution 종료 이후 노드 상태와 캔버스 강조를 기본 상태로 되돌리는 정책을 구현하고 관련 frontend 회귀 테스트를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/execution/types/execution.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow 에서 SIP instance -> Incoming 순서 실행 후 종료 시 Incoming 노드가 빨간 Issue 상태로 남지 않는지 확인`
- Parallel-safe: no

## Notes
- 사용자가 원하는 UX는 "순차 실행 관찰"이며, 종료 후 결과를 계속 남기는 UX보다 기본 상태 복귀를 우선한다.
- backend event 계약을 바꾸지 않고 frontend execution store와 캔버스 표시 정책 범위 안에서 해결하는 것을 우선한다.
