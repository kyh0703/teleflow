# Scenario Create Button Color

## Goal
- scenario tree 상단의 `New Scenario` 버튼을 검은 filled primary에서 더 가벼운 강조 톤으로 조정하고, 기존 생성 동작을 유지한 채 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-scenario-create-button-color.md`

## Workspace
- Branch: feat/v2-scenario-create-button-color
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `ScenarioTree`의 `New Scenario` 버튼을 sidebar와 어울리는 색상/테두리/hover 톤으로 조정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Read Context:
  - `docs/v2/designs/2026-03-31-v2-scenario-create-button-color.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: 버튼 스타일 회귀를 잡는 최소 테스트 assertion을 추가하고 frontend build까지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `docs/v2/designs/2026-03-31-v2-scenario-create-button-color.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 스타일 변경은 `ScenarioTree` 단일 컴포넌트 범위에서 닫고, global token 변경은 하지 않는다.
