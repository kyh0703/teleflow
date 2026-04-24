# Replace Logo Png

## Goal
- 사용자가 제공한 root `logo.png`를 앱 로고/icon asset에 반영하고 검증 가능한 상태로 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-23-v3-replace-logo-png.md
- frontend/scripts/sync-appicon.mjs
- frontend/index.html
- build/README.md

## Workspace
- Branch: feat/v3-replace-logo-png
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: root `logo.png`를 canonical input으로 사용해 앱 로고/icon asset을 교체한다.
- Depends on:
  - none
- Write Scope:
  - logo.png
  - frontend/src/assets/images/logo-universal.png
  - build/appicon.png
  - frontend/public/favicon.png
  - build/windows/icon.ico
  - frontend/src/layouts/app-sidebar.tsx
- Read Context:
  - docs/v3/designs/2026-04-23-v3-replace-logo-png.md
  - frontend/scripts/sync-appicon.mjs
  - frontend/index.html
  - build/README.md
  - logo.png
- Checks:
  - file logo.png frontend/src/assets/images/logo-universal.png build/appicon.png frontend/public/favicon.png build/windows/icon.ico
  - node frontend/scripts/sync-appicon.mjs
- Parallel-safe: no

### Task T2
- Goal: 로고/icon 교체 후 frontend build 경로가 깨지지 않는지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - none
- Read Context:
  - frontend/package.json
  - frontend/index.html
  - frontend/public/favicon.png
  - build/appicon.png
- Checks:
  - npm --prefix frontend run build
  - git status --short
- Parallel-safe: no

## Notes
- `frontend/package.json`의 `prebuild`/`predev`는 `frontend/scripts/sync-appicon.mjs`를 실행해 `build/appicon.png`를 `frontend/public/favicon.png`로 복사한다.
- 구현 중 `frontend/dist/`가 build output으로 갱신될 수 있으면 tracked 여부를 확인하고, 의도하지 않은 generated diff는 별도 판단한다.
