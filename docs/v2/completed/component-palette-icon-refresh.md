# Component Palette Icon Refresh

## Goal
- `Components` 진입 버튼 아이콘을 퍼즐에서 컴포넌트 의미가 더 직접적인 아이콘으로 바꾸고, 같은 의미의 레거시 palette 아이콘도 일치시킨다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v2/designs/2026-04-02-v2-component-palette-icon-refresh.md`

## Workspace
- Branch: feat/v2-component-palette-icon-refresh
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 앱 사이드바와 레거시 activity bar의 `Components` / `Node Palette` 아이콘을 `Component` 계열로 통일한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/features/scenario/builder/components/activity-bar.tsx`
  - `frontend/src/layouts/app-sidebar.test.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-02-v2-component-palette-icon-refresh.md`
  - `frontend/src/router-types.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 시맨틱 변경 없이 아이콘만 교체하는 범위로 유지한다.
