# Settings Language Support

## Goal
- 영어/한국어 locale 선택과 기본 `en` locale을 Settings > General에서 검증 가능한 상태로 구현한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-settings-language-support.md`
- `frontend/src/main.tsx`
- `frontend/src/routes/settings.general.tsx`
- `frontend/src/features/settings/store/app-settings-store.ts`

## Workspace
- Branch: feat/v2-settings-language-support
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: 앱 전역 locale state와 번역 dictionary를 추가하고 기본값 `en` 및 persistence 계약을 구현한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/main.tsx`
  - `frontend/src/lib/i18n/**`
  - `frontend/src/features/settings/store/app-settings-store.ts`
- Read Context:
  - `docs/v2/designs/2026-04-01-v2-settings-language-support.md`
  - `frontend/src/lib/store.ts`
  - `frontend/src/main.tsx`
- Checks:
  - `cd frontend && npx vitest run src/routes/-settings.general.test.tsx src/routes/-settings.media.test.tsx src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

### Task T2
- Goal: Settings > General과 Media, SIP instance property panel에 localized copy를 연결한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/routes/-settings.general.test.tsx`
  - `frontend/src/routes/settings.media.tsx`
  - `frontend/src/routes/-settings.media.test.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Read Context:
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/routes/settings.media.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/main.tsx`
  - `docs/v2/designs/2026-04-01-v2-settings-language-support.md`
- Checks:
  - `cd frontend && npx vitest run src/routes/-settings.general.test.tsx src/routes/-settings.media.test.tsx src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /settings/general 에서 기본 locale이 en이고 selector 변경이 즉시 반영되는지 확인`
  - `manual: /settings/media 와 SIP instance property panel 문구가 locale 전환에 따라 바뀌는지 확인`
- Parallel-safe: no

## Notes
- 새 외부 의존성 없이 최소 locale infrastructure만 추가한다.
