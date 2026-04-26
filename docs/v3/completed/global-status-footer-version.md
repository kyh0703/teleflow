# Global Status Footer Version

## Goal
- 사이드바 내부의 version/copyright status area를 제거하고, 전체 앱 shell 하단의 얇은 status footer에 version 정보를 표시한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-22-v3-global-status-footer-version.md
- docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md
- docs/v3/plans/sidebar-status-bar-version-copyright.md
- frontend/src/layouts/app-sidebar.tsx
- frontend/src/layouts/app-sidebar.test.tsx
- frontend/src/layouts/app-sidebar-guard.test.tsx
- frontend/src/routes/__root.tsx

## Workspace
- Branch: fix/v3-global-status-footer-version
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: sidebar status area를 global app status footer로 이동하고 layout/tests를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/layouts/app-sidebar.tsx
  - frontend/src/layouts/app-sidebar.test.tsx
  - frontend/src/layouts/app-sidebar-guard.test.tsx
  - frontend/src/layouts/flow-layout.tsx
  - frontend/src/layouts/settings-layout.tsx
  - frontend/src/routes/__root.tsx
  - new frontend layout component/test if a small shared status footer component is clearer than expanding `__root.tsx`
- Read Context:
  - docs/v3/designs/2026-04-22-v3-global-status-footer-version.md
  - docs/v3/plans/sidebar-status-bar-version-copyright.md
  - frontend/src/layouts/app-sidebar.tsx
  - frontend/src/routes/__root.tsx
- Checks:
  - cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx
  - cd frontend && npm run build
  - manual: sidebar에 version text가 없고, 전체 layout 하단 status footer에 version 정보가 보이는지 확인
- Parallel-safe: no

## Notes
- `GetAppVersion()` loading/fallback behavior는 유지한다.
- footer는 sidebar rail 내부가 아니라 root app shell의 하단 chrome이어야 한다.
- footer 높이는 얇게 유지하되 main content와 toaster/execution footer가 겹치지 않게 한다.
