# Scenario Tree Toolbar Actions

## Goal
- scenario tree header를 compact icon toolbar로 바꾸고, 새 시나리오 생성과 `최근 수정순 <-> 이름순` 정렬 토글만 제공한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-09-v3-scenario-tree-toolbar-actions.md`

## Workspace
- Branch: feat/v3-scenario-tree-toolbar-actions
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: `ScenarioTree` header를 icon-only 새 시나리오 버튼과 정렬 버튼으로 바꾸고, 정렬 토글 및 관련 접근성/회귀 테스트를 함께 고정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-scenario-tree-toolbar-actions.md`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/features/scenario/builder/components/activity-bar.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
  - `manual: scenario tree header에 icon-only 새 시나리오 버튼과 정렬 버튼만 보이고, 정렬 버튼 클릭 시 목록이 최근 수정순과 이름순으로 전환되는지 확인`
- Parallel-safe: no

## Notes
- 사용자 요청 기준으로 이번 slice는 header action을 `새로운 시나리오`와 `정렬` 두 버튼만 남기는 데 집중한다.
- 정렬 상태는 component local state로 두고 persistence나 추가 sort mode는 넣지 않는다.
