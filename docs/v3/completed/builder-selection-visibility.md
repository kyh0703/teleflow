# Builder Selection Visibility

## Goal
- scenario builder에서 선택된 node와 edge가 light/dark canvas 모두에서 즉시 구분되도록 selection visual contract를 강화하고 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-06-v3-builder-selection-visibility.md`
- `docs/v2/designs/2026-04-06-v2-builder-dark-selection-outline.md`
- `docs/v2/designs/2026-04-06-v2-builder-node-border-selection-alignment.md`

## Workspace
- Branch: feat/v3-builder-selection-visibility
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Task ID: `T1`
- Goal: 공용 `NodeShell`의 selected state를 조정해 builder node selection이 더 또렷하게 보이도록 만들고 관련 테스트 contract를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-06-v3-builder-selection-visibility.md`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
- Checks:
  - cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx
  - manual: /flow/:id 에서 SIP Instance, Command, Event node 선택 상태가 비선택 상태보다 즉시 구분되는지 확인
- Parallel-safe: yes

### Task T2
- Task ID: `T2`
- Goal: `BranchEdge`의 selected stroke treatment를 조정해 선택된 edge가 배경 위에서 더 분명하게 읽히도록 만들고 관련 테스트 contract를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-06-v3-builder-selection-visibility.md`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Checks:
  - cd frontend && npx vitest run src/features/scenario/builder/edges/branch-edge.test.tsx
  - manual: /flow/:id 에서 edge 선택 시 비선택 edge와 dash/contrast/weight 차이가 충분한지 확인
- Parallel-safe: yes

### Task T3
- Task ID: `T3`
- Goal: node/edge selection visual 변경을 통합 검증하고 build 기준으로 마무리한다.
- Depends on:
  - T1
  - T2
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-06-v3-builder-selection-visibility.md`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Checks:
  - cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/edges/branch-edge.test.tsx
  - cd frontend && npm run build
  - manual: /flow/:id 에서 node와 edge를 각각 클릭했을 때 현재 선택 대상이 한눈에 보이는지 확인
- Parallel-safe: no

## Notes
- 구현은 primary repo root에서 하지 않고, `exec-plan`이 준비한 linked worktree 안에서만 시작한다.
- 이번 plan 범위는 selection interaction 변경이 아니라 visual contract 강화다.
