---
feature: sidebar-status-bar-version-copyright
status: plan_ready
created_at: 2026-04-22T15:43:59+09:00
---

# Sidebar Status Bar Version Copyright

## Goal

좌측 레일 상단에 직접 노출되는 앱 버전 텍스트를 제거하고, version과 copyright를 매우 작고 얇은 보조 상태줄 영역에 배치한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - user-provided screenshot showing `v0.1.0` at the top-left of the left rail
- Existing system facts:
  - `frontend/src/layouts/app-sidebar.tsx`가 `GetAppVersion()`으로 버전을 가져와 좌측 레일 상단에 `v{appVersion}`을 렌더링한다.
  - 현재 좌측 레일은 상단 버전 텍스트, 가운데 icon navigation, 하단 settings button 구조다.
  - 관련 테스트는 `frontend/src/layouts/app-sidebar.test.tsx`와 `frontend/src/layouts/app-sidebar-guard.test.tsx`에 있다.
- User brief:
  - "이거 버전이 왼쪽 위에 표기되는데 그렇게 하지말고 되게 얇은 버전이랑 CopyLight 표기용으로 자그만한 상태줄 레이아웃 추가해서 거기다가 넣을까?"

## Plan Handoff
### Scope for Planning
- 좌측 레일 상단의 standalone version label을 제거한다.
- 앱 shell 또는 좌측 레일 하단에 작은 status bar/footer layout을 추가해 version과 copyright를 함께 표시한다.
- 기존 navigation, settings button 위치와 click target을 유지한다.
- app version loading/fallback behavior는 기존 `GetAppVersion()` 흐름을 유지한다.
- footer/status bar가 모바일/좁은 rail에서도 텍스트 overflow 없이 작게 보이도록 스타일을 조정한다.

### Success Criteria
- screenshot처럼 좌측 상단에 `v0.1.0`이 직접 표시되지 않는다.
- version과 copyright가 얇은 보조 상태줄에 표시된다.
- settings button과 navigation icon layout이 깨지지 않는다.
- `GetAppVersion()` 실패 시에도 footer/status bar가 레이아웃을 흔들지 않는다.
- 관련 app sidebar 테스트 또는 frontend build/test가 통과한다.

### Non-Goals
- 앱 버전 API 또는 update settings card 동작 변경.
- 전체 sidebar navigation 구조 개편.
- app branding, 로고, window title 변경.
- update manifest check UI 변경.

### Open Questions
- copyright 문구의 정확한 법적 표기가 정해져 있지 않으므로, 구현은 짧은 `Copyright`/year/app name 수준의 보조 문구로 둔다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx`
- `cd frontend && npm run build`
- manual: 좌측 상단 version label이 사라지고, 작은 status bar/footer에 version/copyright가 보이는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - Sidebar UI and tests: `frontend/src/layouts/app-sidebar.tsx`, `frontend/src/layouts/app-sidebar.test.tsx`, `frontend/src/layouts/app-sidebar-guard.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/layouts/app-sidebar.tsx`
- Likely sequential dependencies:
  - UI 구조 변경 후 테스트 expectation을 맞춘다.
