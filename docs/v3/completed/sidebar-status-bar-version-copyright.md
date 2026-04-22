# Sidebar Status Bar Version Copyright

## Goal
- 좌측 레일 상단의 standalone version label을 제거하고, 작고 얇은 status bar/footer에 version과 copyright 정보를 표시한다.

## Result
- PR: https://github.com/kyh0703/tele-flow/pull/126
- Branch: `feat/v3-sidebar-status-bar-version-copyright`
- 상단 version label을 제거하고, sidebar footer control 아래에 `Application status` 영역을 추가했다.
- status 영역은 app version과 `© TeleFlow`를 작은 보조 텍스트로 표시한다.
- sidebar tests가 console/settings control과 status bar의 새 배치 및 version/copyright 렌더링을 검증한다.

## Files Changed
- `frontend/src/layouts/app-sidebar.tsx`
- `frontend/src/layouts/app-sidebar.test.tsx`
- `docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md`
- `docs/v3/plans/sidebar-status-bar-version-copyright.md`

## Verification
- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx`
  - passed
- `cd frontend && npm run build`
  - passed

## Manual Check
- 좌측 상단 version label이 사라지고, 작은 status bar/footer에 version/copyright가 보이는지 확인한다.
