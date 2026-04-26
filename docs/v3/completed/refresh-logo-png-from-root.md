# Refresh Logo Png From Root

## Goal
- 루트의 새 `logo.png`를 앱 로고/icon asset에 반영하고, 반영 완료 후 루트 입력 PNG를 제거한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-26-v3-refresh-logo-png-from-root.md
- docs/v3/completed/replace-logo-png.md
- frontend/scripts/sync-appicon.mjs
- frontend/index.html
- build/README.md

## Workspace
- Branch: feat/v3-refresh-logo-png-from-root
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: root `logo.png`를 canonical input으로 사용해 앱 로고/icon asset을 갱신한 뒤 root input을 제거한다.
- Depends on:
  - none
- Write Scope:
  - logo.png
  - frontend/src/assets/images/logo-universal.png
  - build/appicon.png
  - frontend/public/favicon.png
  - build/windows/icon.ico
- Read Context:
  - docs/v3/designs/2026-04-26-v3-refresh-logo-png-from-root.md
  - docs/v3/completed/replace-logo-png.md
  - frontend/scripts/sync-appicon.mjs
  - frontend/index.html
  - build/README.md
  - logo.png
- Checks:
  - file frontend/src/assets/images/logo-universal.png build/appicon.png frontend/public/favicon.png build/windows/icon.ico
  - shasum -a 256 frontend/src/assets/images/logo-universal.png build/appicon.png frontend/public/favicon.png
  - node frontend/scripts/sync-appicon.mjs
  - test ! -e logo.png
- Parallel-safe: no

### Task T2
- Goal: 로고/icon 교체 후 frontend build 경로가 깨지지 않는지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/dist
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
- root `logo.png`는 이번 작업의 임시 입력 파일이다. canonical app assets에 반영한 뒤 최종 diff에서는 삭제 상태로 둔다.
- `frontend/package.json`의 `prebuild`/`predev`는 `frontend/scripts/sync-appicon.mjs`를 실행해 `build/appicon.png`를 `frontend/public/favicon.png`로 복사한다.
- `frontend/dist/`가 tracked build output으로 갱신되면 의도된 build artifact인지 확인하고, 불필요한 generated diff는 포함하지 않는다.
