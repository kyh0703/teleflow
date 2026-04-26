---
feature: refresh-logo-png-from-root
status: plan_ready
created_at: 2026-04-26T19:26:56+09:00
---

# Refresh Logo Png From Root

## Goal

루트에 새로 변경된 `logo.png`를 기존 앱 로고와 아이콘 asset에 반영한 뒤, 반영 완료 후 루트의 임시 입력 파일 `logo.png`를 제거한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/completed/replace-logo-png.md`
- Existing system facts:
  - active version은 `v3`다.
  - 기존 로고 교체 흐름은 `frontend/src/assets/images/logo-universal.png`, `build/appicon.png`, `frontend/public/favicon.png`, `build/windows/icon.ico`를 대상으로 했다.
  - `frontend/scripts/sync-appicon.mjs`는 `build/appicon.png`를 `frontend/public/favicon.png`로 동기화한다.
  - 현재 루트 `logo.png`는 사용자가 새로 변경한 1024x1024 PNG다.
- User brief:
  - "지금 프로젝트 루트에 logo.png를 변경했거든 이거 반영해줘 그리고 다 반영되면 프로젝트 루트 png는 지워줘"

## Plan Handoff
### Scope for Planning
- 루트 `logo.png`를 canonical input으로 사용해 앱이 실제로 참조하는 로고/icon asset을 갱신한다.
- `frontend/src/assets/images/logo-universal.png`와 `build/appicon.png`를 새 입력 이미지 기준으로 갱신한다.
- favicon은 기존 sync script를 실행해 `build/appicon.png` 기준으로 동기화한다.
- Windows icon이 stale asset이면 기존 `build/windows/icon.ico`도 새 로고 기준으로 재생성하거나 제거/재생성 가능한 상태로 맞춘다.
- 위 반영과 검증이 끝난 뒤 루트 `logo.png`를 삭제한다.

### Success Criteria
- 앱 사이드바 로고 import가 참조하는 PNG가 새 루트 `logo.png` 내용과 일치한다.
- `build/appicon.png`와 `frontend/public/favicon.png`가 새 로고 내용과 일치한다.
- `frontend` build가 통과한다.
- 프로젝트 루트의 `logo.png`는 최종 diff에서 삭제 상태다.

### Non-Goals
- 로고 디자인 자체 수정.
- 앱 레이아웃, 브랜딩 문구, window title 변경.
- OS별 installer 설정 변경.

### Open Questions
- 없음. 루트의 현재 `logo.png`를 새 canonical input으로 사용한다.

### Suggested Validation
- `file frontend/src/assets/images/logo-universal.png build/appicon.png frontend/public/favicon.png`
- `shasum -a 256 frontend/src/assets/images/logo-universal.png build/appicon.png frontend/public/favicon.png`
- `node frontend/scripts/sync-appicon.mjs`
- `npm --prefix frontend run build`
- `test ! -e logo.png`

### Parallelization Hints
- Candidate write boundaries:
  - Asset replacement: `frontend/src/assets/images/logo-universal.png`, `build/appicon.png`, `frontend/public/favicon.png`, `build/windows/icon.ico`, `logo.png`
  - Verification only: frontend build and file/hash checks
- Shared files to avoid touching in parallel:
  - Binary image/icon assets should be updated by one task only.
- Likely sequential dependencies:
  - Copy root `logo.png` to canonical assets first, run sync script second, delete root `logo.png` last, then verify.
