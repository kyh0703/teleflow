---
feature: global-status-footer-version
status: plan_ready
created_at: 2026-04-22T22:02:30+09:00
---

# Global Status Footer Version

## Goal

사이드바 안에 남아 있는 버전 정보를 제거하고, 전체 앱 레이아웃 하단에 얇은 status footer를 추가해 version 정보를 표시할 수 있게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md`
  - `docs/v3/plans/sidebar-status-bar-version-copyright.md`
  - user-provided screenshot showing `v0.1.0` inside the left sidebar rail
- Existing system facts:
  - 이전 `sidebar-status-bar-version-copyright` 작업은 좌측 레일 안쪽의 작은 status area에 version/copyright를 배치하는 방향이었다.
  - 현재 사용자는 version 정보가 sidebar에 남는 것을 원하지 않고, 전체 레이아웃에 얇은 footer status bar를 요구한다.
  - version source는 기존 app version loading/fallback behavior를 재사용해야 한다.
- Bug brief:
  - "$fix-bug [Image #1] 사이드바에 있는 버전정보는지워주고 전체레이아웃에 얇게 스테이터스 푸터를 만들어서 거기에 버전정보를 넣을수있게해줘"
- Reproduction:
  - 앱 좌측 sidebar rail 하단 또는 내부 status area에 `v0.1.0` 같은 version text가 표시된다.
- Expected vs Actual:
  - Expected: sidebar에는 version text가 없고, 전체 앱 shell 하단의 얇은 status footer에 version 정보가 표시된다.
  - Actual: version text가 sidebar 영역 안에 표시되어 sidebar chrome 일부처럼 보인다.
- Suspected Cause:
  - version/copyright status UI가 global shell boundary가 아니라 `app-sidebar` 내부에 구현되어 있다.
- Regression Risk:
  - 사이드바 navigation/settings click target, main content height, 기존 execution footer 또는 timeline footer와 겹칠 수 있다.
  - footer 높이를 새로 확보하지 않으면 하단 콘텐츠가 가려지거나 전체 레이아웃 overflow가 생길 수 있다.

## Plan Handoff
### Scope for Planning
- sidebar component에서 version/copyright 렌더링을 제거한다.
- 전체 앱 shell에 얇은 status footer 영역을 추가하고, 기존 version source를 재사용해 footer에 version 정보를 표시한다.
- footer는 navigation rail이 아니라 앱 전체 width에 걸친 layout chrome으로 둔다.
- main content 영역이 footer 높이를 고려하도록 layout height/flex structure를 조정한다.
- 관련 sidebar/layout tests를 갱신해 version 정보 위치와 sidebar 제거를 검증한다.

### Success Criteria
- user screenshot의 sidebar 위치에 `v0.1.0` 같은 version text가 표시되지 않는다.
- version 정보는 전체 layout 하단의 얇은 status footer에 표시된다.
- footer가 sidebar icon navigation/settings button과 겹치지 않는다.
- main content, builder, execution footer/timeline 영역이 새 status footer 때문에 가려지거나 overflow되지 않는다.
- 관련 frontend tests와 build가 통과한다.

### Non-Goals
- version API, update manifest, copyright 법적 문구 정책 변경.
- sidebar navigation 구조 개편.
- execution log/timeline footer 기능 변경.
- 앱 release version 자체 변경.

### Open Questions
- footer에 copyright까지 표시할지 여부는 이번 요청에서 명시되지 않았다. 구현은 version 정보를 우선으로 하고, 기존 copyright 문구가 이미 있으면 같은 footer에 보조 텍스트로 유지할 수 있다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx`
- `cd frontend && npm run build`
- manual: sidebar에 version text가 없고, 전체 layout 하단 status footer에 version 정보가 보이는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - App shell/sidebar layout and tests: `frontend/src/layouts/app-sidebar.tsx`, layout route/root files, related layout tests
- Shared files to avoid touching in parallel:
  - `frontend/src/layouts/app-sidebar.tsx`
  - root/app shell layout component
- Likely sequential dependencies:
  - version source 위치를 먼저 파악한 뒤, sidebar removal과 global footer insertion을 같은 pass에서 조정한다.
