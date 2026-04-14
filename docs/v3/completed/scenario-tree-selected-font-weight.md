# Scenario Tree Selected Font Weight

## Goal
- scenario tree에서 현재 선택된 시나리오 이름을 더 굵은 typography로 보여 active row 인지를 높이고, 관련 UI 계약을 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-scenario-tree-selected-font-weight.md`

## Workspace
- Branch: feat/v3-scenario-tree-selected-font-weight
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: scenario tree row label rendering에서 현재 선택된 scenario의 font weight를 더 강하게 만들어 active row가 텍스트만으로도 구분되게 한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-14-v3-scenario-tree-selected-font-weight.md`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: component test에 선택 row typography 계약을 추가하고 scenario tree regression 및 build를 다시 확인한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `docs/v3/designs/2026-04-14-v3-scenario-tree-selected-font-weight.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
  - `manual: scenario tree에서 선택된 시나리오 이름이 더 굵게 보이는지 확인`
- Parallel-safe: no

## Notes
- 기존 chevron current indicator와 save-status dot은 유지하고, typography emphasis만 조정한다.
