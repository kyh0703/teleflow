# Scenario Tree Toolbar Actions

## Goal
- scenario tree header의 sort action을 토글 버튼에서 드롭다운 메뉴로 바꾸고, 이름/업데이트 날짜/생성일 기준을 명시적으로 선택할 수 있게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-09-v3-scenario-tree-toolbar-actions.md`
- `frontend/src/components/ui/dropdown-menu.tsx`

## Workspace
- Branch: feat/v3-scenario-tree-toolbar-actions-dropdown
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: `ScenarioTree` header sort action을 dropdown trigger + radio menu로 바꾸고, 6개 sort criteria와 목록 재정렬 로직을 붙인다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-scenario-tree-toolbar-actions.md`
  - `frontend/src/components/ui/dropdown-menu.tsx`
  - `frontend/src/components/ui/theme-toggle.tsx`
- Checks:
  - cd frontend && npx vitest run src/features/scenario/components/scenario-tree.test.tsx
  - cd frontend && npm run build
  - manual: sort icon 클릭 시 dropdown이 열리고 현재 기준 하나만 선택되는지 확인
- Parallel-safe: no

### Task T2
- Goal: `ScenarioTree` 테스트를 dropdown open/selection과 각 sort criteria의 정렬 결과 기준으로 갱신해 회귀를 막는다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-scenario-tree-toolbar-actions.md`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Checks:
  - cd frontend && npx vitest run src/features/scenario/components/scenario-tree.test.tsx
  - cd frontend && npm run build
  - manual: 이름/업데이트/생성일 기준을 바꿔도 row action과 selection이 그대로 동작하는지 확인
- Parallel-safe: no

## Notes
- 이번 slice는 header action 중 sort UX만 `toggle`에서 `dropdown criteria`로 바꾸는 작업이다.
- 정렬 상태는 component local state로 유지하고 persistence는 추가하지 않는다.
- 이미 `main`에 반영된 compact toolbar 변경 위에 덧붙여 구현한다.
