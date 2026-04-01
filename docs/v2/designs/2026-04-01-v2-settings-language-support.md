---
feature: settings-language-support
status: plan_ready
created_at: 2026-04-01T22:30:00+09:00
---

# Settings Language Support

## Goal

- SIPFLOW가 영어와 한국어 UI를 지원하고, Settings > General에서 테마 선택 바로 아래에 동일한 형태의 언어 선택 UI를 제공하며, 기본 언어는 `en`으로 시작하게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - General settings UI는 `frontend/src/routes/settings.general.tsx`에서 theme selector 카드 패턴으로 렌더링된다.
  - 현재 앱은 theme persistence만 갖고 있고, app settings store는 PBX instance 설정만 저장한다.
  - `frontend/src/main.tsx`는 `next-themes`의 `ThemeProvider`를 사용하며, 별도 locale/i18n provider는 아직 없다.
  - 현재 Settings > General 텍스트와 pending 문구는 한국어로 하드코딩되어 있다.
- User brief:
  - 우리 언어셋을 영어랑 한글을 지원하고 싶어 언어셋 변경은 설정에서 general에 테마 바꾸는거 밑에 똑같은 모양으로 언어셋 설정하게 바꾸면 될것같고 기본 언어셋은 en으로 하고싶어

## Plan Handoff
### Scope for Planning
- 앱 전역에서 사용할 최소 locale state와 persistence 방식을 추가한다.
- 지원 locale은 `en`과 `ko` 두 개로 제한한다.
- Settings > General에 테마 selector 아래 동일한 시각 패턴의 language selector를 추가한다.
- 현재 하드코딩된 General settings 관련 UI 문구와 로딩 문구를 locale 기반 문자열로 바꾼다.
- 앱 시작 기본 locale은 저장된 값이 없을 때 `en`이 되게 한다.

### Success Criteria
- 사용자가 Settings > General에서 `English`와 `한국어` 중 하나를 선택할 수 있다.
- 선택한 locale이 저장되고 앱 재진입 시 유지된다.
- 저장된 locale이 없으면 기본 locale은 `en`이다.
- General settings 화면의 title, description, selector label 같은 핵심 UI 문구가 선택 locale에 맞게 바뀐다.
- language selector는 기존 theme selector와 동일한 정보 구조와 밀도의 카드형 패턴을 따른다.

### Non-Goals
- 전체 앱의 모든 화면을 이번 feature에서 완전 번역하는 작업
- 원격 번역 관리 시스템이나 새 외부 의존성 도입
- `en`, `ko` 외 추가 locale 지원

### Open Questions
- 없음. 우선은 General settings를 시작점으로 하는 최소 locale infrastructure와 선택 UI를 단일 feature로 닫는다.

### Suggested Validation
- `npm --prefix frontend test -- --runInBand`
- `npm --prefix frontend build`
- manual: `/settings/general`에서 기본 locale이 `en`인지 확인
- manual: language selector를 `ko`로 바꿨을 때 General settings 문구가 한국어로 바뀌고 새로고침 후 유지되는지 확인
- manual: theme selector와 language selector가 같은 카드 패턴 안에서 시각적으로 정렬되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - locale state/provider and translation dictionary: `frontend/src/**/i18n*`, `frontend/src/main.tsx`, `frontend/src/features/settings/store/**`
  - General settings UI integration: `frontend/src/routes/settings.general.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/main.tsx`
- Likely sequential dependencies:
  - locale storage contract와 translation accessor를 먼저 정한 뒤 General settings UI에 selector와 localized copy를 연결한다.
