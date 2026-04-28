---
feature: settings-modal-overlay
status: plan_ready
created_at: 2026-04-28T09:59:06+09:00
---

# Settings Modal Overlay

## Goal

좌측 앱 rail의 Settings 버튼을 별도 `/settings/*` 페이지 이동 대신 Obsidian 스타일의 overlay modal 진입으로 전환해, 사용자가 현재 작업 맥락을 유지한 채 General/SIP 설정을 편집할 수 있게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-27-v3-sip-pbx-settings-modal.md`
- Existing system facts:
  - `frontend/src/layouts/app-sidebar.tsx`의 Settings 버튼은 현재 `handleNavigate('/settings/general')`를 호출한다.
  - `/settings/general`과 `/settings/sip` route는 `frontend/src/layouts/settings-layout.tsx` 내부에서 좌측 settings nav와 content를 렌더링한다.
  - 앱은 이미 `overlay-kit`의 `overlay.openAsync`와 shared `Modal` 컴포넌트를 사용한다.
  - PBX 설정 추가 modal은 `react-hook-form`, `zod`, `zodResolver`, `overlay-kit` 조합을 사용한다.
  - `react-bootstrap` reference는 form validation을 `react-hook-form + @hookform/resolvers + zod`로, modal/overlay를 `overlay-kit`로 구성하는 패턴을 권장한다.
- User brief:
  - "[Image #1] 우리 설정버튼 누르면 페이지로 이동해서 작성하는데 그렇게 하지말고 옵시디언같이 모달로 구성하는게 나을것같아 toss overlay-kit이랑 zod사용해서 react-bootstrap에 예시있거든 그거 보고 다시 전환 구현해줘"

## Plan Handoff
### Scope for Planning
- Settings rail 버튼 클릭 시 route navigation 대신 `overlay-kit` modal helper를 연다.
- Modal 안에는 Obsidian처럼 좌측 settings category list와 우측 content panel을 함께 배치한다.
- Modal tab state는 `zod` schema로 검증한 `'general' | 'sip'` 값만 허용하고, 기본값은 `general`로 둔다.
- 기존 `/settings/general`, `/settings/sip` 직접 route는 deep link와 테스트 안정성을 위해 유지한다.
- 현재 General settings와 SIP settings의 실제 편집 컴포넌트를 modal과 route가 재사용하도록 분리하거나 props로 shell 차이를 흡수한다.

### Success Criteria
- 좌측 rail의 Settings 버튼을 누르면 현재 route가 `/settings/general`로 바뀌지 않고 settings modal이 열린다.
- Modal에서 General/SIP 탭 전환 후 각 설정을 기존과 동일하게 편집할 수 있다.
- Modal close 후 사용자는 원래 flow/settings route에 남아 있다.
- 기존 `/settings/general`과 `/settings/sip` 직접 접근은 계속 렌더링된다.
- Settings modal tab/default parsing에 zod가 사용된다.
- AppSidebar/settings 관련 tests가 modal open과 기존 route 렌더링 보존을 검증한다.

### Non-Goals
- Settings 데이터 모델 변경
- PBX 추가 modal 동작 변경
- `/settings/*` routes 제거
- 앱 전체 navigation 구조 재설계
- 새 UI 라이브러리 도입

### Open Questions
- 없음. 이미지 기준으로 modal 좌측 nav + 우측 content layout을 적용하고, 현재 app rail 버튼만 modal 진입으로 바꾼다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/settings-layout.test.tsx src/routes/-settings.general.test.tsx src/routes/-settings.sip.test.tsx`
- `cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx src/features/settings/components/pbx-settings-modal.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 Settings 버튼 클릭 후 URL이 유지되고 modal이 열리는지 확인한다.
- manual: modal 안에서 General/SIP 전환, language/theme 변경, SIP table 편집, PBX 추가 modal 중첩 동작을 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/settings/components/settings-modal.tsx`
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/layouts/app-sidebar.tsx`
  - 관련 tests: `frontend/src/layouts/app-sidebar.test.tsx`, `frontend/src/layouts/settings-layout.test.tsx`, `frontend/src/routes/-settings.*.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/settings/components/pbx-settings-modal.tsx`
- Likely sequential dependencies:
  - settings content shell 재사용 구조를 먼저 만든 뒤 AppSidebar click flow를 modal helper로 전환하고, 마지막에 tests를 갱신한다.
