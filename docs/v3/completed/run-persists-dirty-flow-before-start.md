# Run Persists Dirty Flow Before Start

## Goal
- 실행 버튼 경로가 dirty scenario의 최신 flowData를 먼저 저장한 뒤 backend 실행을 시작하도록 맞춰서, `INCOMING` timeout 같은 편집값이 이전 저장본의 기본값으로 실행되지 않게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-06-v3-run-persists-dirty-flow-before-start.md`

## Workspace
- Branch: feat/v3-run-persists-dirty-flow-before-start
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Task ID: `T1`
- Goal: current scenario 실행 경로와 scenario tree 실행 경로가 모두 run 전에 dirty flow를 저장하도록 공통 persistence 흐름을 연결한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/hooks/use-persist-flow-session.ts`
  - related execution/scenario tests if wiring changes need them
- Read Context:
  - `docs/v3/designs/2026-04-06-v3-run-persists-dirty-flow-before-start.md`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/execution/hooks/use-engine-api.ts`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
- Parallel-safe: no

### Task T2
- Task ID: `T2`
- Goal: dirty 상태에서 실행할 때 저장이 선행되는 회귀 테스트를 보강하고 builder run 경로와 동작 계약을 맞춘다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/components/execution-toolbar.test.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - any newly added frontend test helpers for run persistence
- Read Context:
  - `frontend/src/features/scenario/hooks/use-persist-flow-session.ts`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow/:id 에서 INCOMING timeout을 5000으로 바꾼 직후 Run 했을 때 log timeout이 5s 기준으로 동작하는지 확인`
- Parallel-safe: no

## Notes
- 구현은 primary repo root에서 하지 않고 `exec-plan`이 준비한 linked worktree 안에서만 진행한다.
- backend parser/executor는 저장된 `timeout` 값을 이미 사용하므로, 이번 범위는 frontend run 진입점의 저장 누락 회귀 방지에 집중한다.
