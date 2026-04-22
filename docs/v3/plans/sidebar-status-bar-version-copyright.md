# Sidebar Status Bar Version Copyright

## Goal
- 좌측 레일 상단의 standalone version label을 제거하고, 작고 얇은 status bar/footer에 version과 copyright 정보를 표시한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md
- frontend/src/layouts/app-sidebar.tsx
- frontend/src/layouts/app-sidebar.test.tsx
- frontend/src/layouts/app-sidebar-guard.test.tsx

## Workspace
- Branch: feat/v3-sidebar-status-bar-version-copyright
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: app sidebar의 version display를 상단에서 제거하고, 좌측 레일 하단에 작은 version/copyright status bar를 추가한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/layouts/app-sidebar.tsx
  - frontend/src/layouts/app-sidebar.test.tsx
  - frontend/src/layouts/app-sidebar-guard.test.tsx
- Read Context:
  - docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md
  - frontend/src/layouts/app-sidebar.tsx
  - frontend/src/layouts/app-sidebar.test.tsx
  - frontend/src/layouts/app-sidebar-guard.test.tsx
- Checks:
  - cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx
  - cd frontend && npm run build
  - manual: 좌측 상단 version label이 사라지고, 작은 status bar/footer에 version/copyright가 보이는지 확인
- Parallel-safe: no

## Notes
- 기존 `GetAppVersion()` 로딩/실패 fallback은 유지한다.
- status bar는 navigation/settings click target과 겹치지 않도록 하단에 작게 배치한다.
