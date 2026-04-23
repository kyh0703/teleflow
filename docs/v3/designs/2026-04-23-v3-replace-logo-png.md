---
feature: replace-logo-png
status: plan_ready
created_at: 2026-04-23T17:49:48+09:00
---

# Replace Logo Png

## Goal

앱에서 사용 중인 기존 로고 이미지를 사용자가 제공한 `logo.png`로 교체한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - root에 새 `logo.png`가 존재한다.
  - 현재 로고 관련 파일 후보는 `frontend/src/assets/images/logo-universal.png`, `frontend/public/favicon.png`, `build/appicon.png`, `build/windows/icon.ico`다.
  - `frontend/scripts/sync-appicon.mjs`가 앱 아이콘 동기화 경로일 가능성이 있다.
- User brief:
  - "우리로고 logo.png로 바꾸고싶거든 그거 작업좀"

## Plan Handoff
### Scope for Planning
- 기존 UI/앱 로고 참조 경로를 확인한다.
- 사용자가 제공한 root `logo.png`를 앱에서 실제로 렌더링되는 로고 asset으로 반영한다.
- 필요한 경우 favicon 또는 app icon 동기화 스크립트가 관리하는 파생 asset도 함께 갱신한다.

### Success Criteria
- 앱의 기존 로고 표시 위치가 새 `logo.png` 기반 이미지로 바뀐다.
- 정적 asset import/build 경로가 깨지지 않는다.
- 변경된 이미지 asset과 참조 코드가 일관된다.

### Non-Goals
- 로고 디자인 자체를 수정하지 않는다.
- 브랜딩 문구, 색상 체계, 레이아웃을 별도 변경하지 않는다.
- 릴리스 패키징 전체 검증이나 서명 작업은 포함하지 않는다.

### Open Questions
- 없음. root의 `logo.png`를 canonical source로 사용한다.

### Suggested Validation
- 로고 참조 검색으로 모든 교체 대상 확인.
- 프론트엔드 build 또는 타입/린트 검증.
- 가능하면 앱 화면에서 로고가 새 asset으로 표시되는지 확인.

### Parallelization Hints
- Candidate write boundaries:
  - Asset copy/update: `frontend/src/assets/images/`, `frontend/public/`, `build/`
  - Code reference updates: logo를 import하거나 렌더링하는 frontend component
- Shared files to avoid touching in parallel:
  - 로고를 직접 import하는 layout/header/sidebar component
  - icon 동기화 스크립트가 수정하는 generated asset 파일
- Likely sequential dependencies:
  - 실제 로고 참조 위치 식별 후 asset 갱신 범위 결정.
  - asset 갱신 후 build/visual validation 수행.
