---
feature: settings-media-removal
status: plan_ready
created_at: 2026-04-06T09:23:10+09:00
---

# Settings Media Removal

## Goal

- `Settings`에서 아직 쓰임이 정해지지 않은 `Media` 탭과 전용 화면을 제거해 정보 구조를 `General`, `SIP` 두 영역으로 단순화한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 settings route 계약은 `/settings/general`, `/settings/sip`, `/settings/media`를 포함한다.
  - 프론트엔드에는 `settings.media.tsx`, `-settings.media.test.tsx`, settings tab label, route tree 생성물, sidebar/settings layout 링크가 남아 있다.
  - 최근 v2 변경은 settings 탭 강조와 언어 지원까지 `Media` 탭이 존재한다는 전제를 사용했다.
  - backend의 `MediaBinding`과 scenario builder의 media command 기능은 settings 화면과 별개로 존재한다.
- User brief:
  - `settings에 media는 없애줘 당장 어떻게 써야될지 생각이 안나네`

## Plan Handoff
### Scope for Planning
- settings navigation, route selection, route registration에서 `media` 탭과 `/settings/media` 경로를 제거한다.
- 더 이상 사용하지 않는 media settings page, 해당 route test, settings 전용 i18n copy를 제거하거나 현재 IA에 맞게 정리한다.
- settings 구조를 설명하는 문서와 수동 검증 문구 중 `/settings/media`를 전제하는 항목을 이번 변경 범위 안에서 함께 갱신한다.
- media command/backend binding처럼 settings 외부의 실제 media 기능은 건드리지 않는다.

### Success Criteria
- 앱의 settings 진입점에서 탭 목록이 `General`, `SIP`만 노출된다.
- `/settings/media`에 대한 프론트엔드 라우트 참조와 전용 화면 파일이 제거되어 더 이상 빌드 대상에 남지 않는다.
- settings 관련 테스트와 문서가 두 탭 구조를 기준으로 갱신된다.
- frontend 테스트 또는 빌드로 route/tree 정합성이 확인된다.

### Non-Goals
- backend `MediaBinding` 제거
- scenario builder의 `PlayAudio`, WAV picker 등 media 기능 변경
- settings `General` 또는 `SIP` 내부 정보 구조 재설계
- media 기능을 다른 settings 탭으로 재배치하는 신규 UX 추가

### Open Questions
- 없음. 현재 요청은 settings IA에서 `Media`를 제거하는 방향으로 충분히 명확하다.

### Suggested Validation
- `cd frontend && npm run test -- --run src/layouts/settings-layout.test.tsx src/routes/-settings.general.test.tsx`
- `cd frontend && npm run build`
- manual: settings 화면에서 `General`, `SIP`만 보이는지 확인
- manual: 기존 `/settings/media` 직접 진입이 남아 있지 않은지 확인

### Parallelization Hints
- Candidate write boundaries:
  - settings layout / route selection / router type 정리
  - media settings page, 테스트, i18n 문구 및 관련 docs 정리
- Shared files to avoid touching in parallel:
  - `frontend/src/routeTree.gen.ts`
  - `frontend/src/lib/i18n/messages.ts`
  - `docs/ARCHITECTURE.md`
- Likely sequential dependencies:
  - route와 navigation 정리 후 생성물/테스트/문서 정리를 맞추는 순서가 안전하다.
