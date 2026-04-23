# Flow Builder Sidebar Rail Visual Regression

## Goal
- Flow builder에서 command palette 왼쪽 global app sidebar가 의도치 않은 별도 dark sidebar처럼 보이는 Apple theme refresh 회귀를 줄이고, navigation rail과 footer/palette surface hierarchy를 안정화한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/DESIGN.md`
- `docs/v3/designs/2026-04-23-v3-flow-builder-sidebar-rail-visual-regression.md`
- `docs/v3/designs/2026-04-23-v3-frontend-apple-theme-refresh.md`
- `docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md`

## Workspace
- Branch: feat/v3-frontend-apple-theme-refresh
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: AppSidebar와 adjacent builder palette surface를 조정해 left rail이 의도된 app chrome으로 읽히게 하고 footer 분리 contract를 유지한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/app-sidebar.test.tsx`
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - `frontend/src/layouts/app-status-footer.tsx`
  - `frontend/src/layouts/app-status-footer.test.tsx`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
- Read Context:
  - `docs/DESIGN.md`
  - `docs/v3/designs/2026-04-23-v3-flow-builder-sidebar-rail-visual-regression.md`
  - `docs/v3/designs/2026-04-23-v3-frontend-apple-theme-refresh.md`
  - `docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/app-status-footer.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-status-footer.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/routes/-flow.$id.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow/:id에서 command palette 왼쪽 rail이 의도치 않은 별도 sidebar처럼 보이지 않고 footer text가 잘리지 않는지 확인`
- Parallel-safe: no

## Notes
- 이 plan은 #132 `feat/v3-frontend-apple-theme-refresh` PR에서 발견된 visual regression을 그 PR 브랜치 위에서 고치는 후속 작업이다.
- global navigation rail은 제거하지 않는다. 색/경계/adjacent surface만 조정한다.
- version/copyright는 sidebar 내부가 아니라 `AppStatusFooter` contract를 유지한다.
- backend, SIP runtime, scenario schema, drag/drop semantics는 변경하지 않는다.
