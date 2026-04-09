# Scenario Tree Toolbar Actions

## Goal
- scenario tree 상단을 compact icon toolbar로 바꾸고, 새 시나리오 생성 버튼과 정렬 토글 버튼을 추가해 목록 헤더를 더 직접적으로 조작할 수 있게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-09-v3-scenario-tree-toolbar-actions.md`
- `docs/v2/completed/scenario-create-button-color.md`
- `frontend/src/features/scenario/components/scenario-tree.tsx`
- `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- `frontend/src/layouts/app-sidebar.tsx`

## Workspace
- Branch: feat/v3-scenario-tree-toolbar-actions
- Base: main
- Isolation: required
- Created by: `exec-plan` via `git-worktree`

## Task Graph
### Task T1
- Goal: `ScenarioTree` header를 icon-only action toolbar로 바꾸고, `최근 수정순`과 `이름순` 사이를 전환하는 sort toggle 및 관련 regression test를 구현한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-scenario-tree-toolbar-actions.md`
  - `docs/v2/completed/scenario-create-button-color.md`
  - `frontend/src/layouts/app-sidebar.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/scenario/components/scenario-tree.test.tsx`
  - `cd frontend && npm run build`
  - `manual: scenario tree header에 새 시나리오 icon button과 정렬 icon button이 한 줄로 보이고, 정렬 토글 시 목록 순서가 최근 수정순과 이름순으로 바뀌는지 확인`
- Parallel-safe: no

## Notes
- 정렬 버튼의 첫 slice는 dropdown 없이 단일 toggle로 제한한다.
- 기본 정렬은 repository가 내려주는 `updated_at DESC`를 유지하고, 이름순만 client-side 정렬로 덮는다.
- 새 시나리오 생성 modal, row action(run/rename/delete), scenario repository contract는 변경하지 않는다.
