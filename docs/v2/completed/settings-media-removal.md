# Settings Media Removal

## Goal
- `Settings` 정보 구조를 `General`, `SIP` 두 탭으로 단순화하고, 더 이상 쓰지 않는 `Media` settings route/page 참조를 제거한 상태로 검증 가능하게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-06-v2-settings-media-removal.md`
- `docs/v2/designs/2026-04-02-v2-settings-tab-text-emphasis.md`
- `docs/v2/designs/2026-04-01-v2-settings-language-support.md`

## Workspace
- Branch: feat/v2-settings-media-removal
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: settings navigation, route registration, media page/test/i18n/docs 참조를 한 번에 정리해 `Media` 탭이 완전히 빠진 settings slice를 만든다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/layouts/settings-layout.test.tsx`
  - `frontend/src/routes/settings.tsx`
  - `frontend/src/routes/settings.media.tsx`
  - `frontend/src/routes/-settings.media.test.tsx`
  - `frontend/src/routeTree.gen.ts`
  - `frontend/src/router-types.ts`
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-02-v2-settings-tab-text-emphasis.md`
  - `docs/v2/completed/settings-language-support.md`
  - `docs/v2/completed/settings-tab-text-emphasis.md`
- Read Context:
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/routes/settings.sip.tsx`
  - `frontend/src/routeTree.gen.ts`
  - `docs/v2/designs/2026-04-06-v2-settings-media-removal.md`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/settings-layout.test.tsx src/routes/-settings.general.test.tsx`
  - `cd frontend && npm run build`
  - `manual: settings 화면에서 탭이 General, SIP만 보이는지 확인`
  - `manual: /settings/media 직접 진입이 더 이상 settings 탭으로 연결되지 않는지 확인`
- Parallel-safe: no

## Notes
- shared route/i18n/generated file가 많아 단일 task로 처리하는 편이 안전하다.
- backend media 기능과 builder media command는 이번 plan 범위 밖이다.
