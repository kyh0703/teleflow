# App Icon Reflection

## Goal
- `build/appicon.png` 변경이 frontend favicon과 Wails 빌드 산출물에서 일관되게 보이도록 반영 경로를 닫는다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-02-v2-app-icon-reflection.md`

## Workspace
- Branch: feat/v2-app-icon-reflection
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: frontend build/dev 전에 `build/appicon.png`를 favicon 자산으로 동기화하고 `index.html`이 그 자산을 참조하도록 만든다.
- Depends on:
  - none
- Write Scope:
  - `build/appicon.png`
  - `frontend/package.json`
  - `frontend/index.html`
  - `frontend/scripts/sync-appicon.mjs`
  - `frontend/public/favicon.png`
- Read Context:
  - `build/appicon.png`
  - `build/README.md`
  - `wails.json`
- Checks:
  - cd frontend && npm run build
  - wails build -clean
  - manual: build/bin/sipflow.app/Contents/Resources/iconfile.icns와 frontend/dist/favicon.png 생성 여부 확인
- Parallel-safe: no

## Notes
- macOS app bundle icon은 Wails build 과정에서 이미 다시 생성되고 있으므로, 이번 plan은 frontend 쪽 미연결 경로를 우선 정리한다.
- Windows `build/windows/icon.ico`는 기존 파일이 있으면 자동 재생성되지 않으므로 후속 범위가 필요하면 별도 feature로 다룬다.
