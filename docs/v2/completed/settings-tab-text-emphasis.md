# Settings Tab Text Emphasis

## Goal
- settings 탭 목록에서 아이콘을 제거하고 라벨 텍스트를 더 두껍게 보여 주는 최소 vertical slice를 구현하고 검증한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-02-v2-settings-tab-text-emphasis.md`

## Workspace
- Branch: feat/v2-settings-tab-text-emphasis
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: settings 탭 링크에서 아이콘 렌더링을 제거하고 텍스트 weight를 조정한 뒤 관련 레이아웃 테스트를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/layouts/settings-layout.test.tsx`
- Read Context:
  - `frontend/src/routes/settings.tsx`
  - `frontend/src/router-types.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/settings-layout.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /settings/general`, `/settings/sip`, `/settings/media`에서 탭 아이콘이 사라지고 라벨이 더 두껍게 보이는지 확인`
- Parallel-safe: no

## Notes
- root workspace에서는 문서 handoff까지만 유지하고, 실제 코드 변경은 `exec-plan`이 준비한 linked worktree에서만 진행한다.
