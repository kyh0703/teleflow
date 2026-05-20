# Sidebar Logo Flow Root Navigation

## Goal
- 사이드바 상단 로고 클릭이 flow root page(`/flow`)로 이동하지 않는 문제를 고치고, dirty flow session guard를 유지한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-26-v3-sidebar-logo-flow-root-navigation.md
- frontend/src/layouts/app-sidebar.tsx
- frontend/src/layouts/app-sidebar-guard.test.tsx
- frontend/src/routes/index.tsx

## Workspace
- Branch: fix/v3-sidebar-logo-flow-root-navigation
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: sidebar logo click을 `/flow` root navigation으로 연결하고 dirty save guard regression test를 추가한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/layouts/app-sidebar.tsx
  - frontend/src/layouts/app-sidebar-guard.test.tsx
- Read Context:
  - docs/v3/designs/2026-04-26-v3-sidebar-logo-flow-root-navigation.md
  - frontend/src/routes/index.tsx
  - frontend/src/layouts/app-sidebar.tsx
  - frontend/src/layouts/app-sidebar-guard.test.tsx
- Checks:
  - cd frontend && npm exec vitest run src/layouts/app-sidebar-guard.test.tsx
  - npm --prefix frontend run build
  - manual: /flow/:id에서 sidebar logo 클릭 시 /flow root page로 이동하는지 확인
- Parallel-safe: no

## Notes
- Destination은 `/` redirect가 아니라 `/flow`로 직접 지정한다.
- 로고는 별도 버튼 chrome 없이 기존 이미지처럼 보여야 한다.
- 기존 `handleNavigate`를 재사용해 save failure와 navigate error handling을 유지한다.
