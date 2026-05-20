# Settings Modal Overlay

## Goal
- 좌측 앱 rail의 Settings 버튼을 route navigation 대신 `overlay-kit` modal flow로 전환하고, 기존 settings route와 편집 기능은 유지한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-28-v3-settings-modal-overlay.md`
- `docs/v3/designs/2026-04-27-v3-sip-pbx-settings-modal.md`
- `frontend/src/layouts/app-sidebar.tsx`
- `frontend/src/layouts/settings-layout.tsx`
- `frontend/src/routes/settings.general.tsx`
- `frontend/src/routes/settings.sip.tsx`
- `frontend/src/features/settings/components/pbx-settings-modal.tsx`
- `/home/overthinker/.codex/skills/react-bootstrap/SKILL.md`

## Workspace
- Branch: feat/v3-settings-modal-overlay
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Settings content shell을 route와 modal이 함께 재사용할 수 있도록 정리하고, Obsidian 스타일 settings modal helper를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/features/settings/components/settings-modal.tsx`
  - `frontend/src/layouts/settings-layout.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-28-v3-settings-modal-overlay.md`
  - `frontend/src/routes/settings.tsx`
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/routes/settings.sip.tsx`
  - `frontend/src/features/settings/components/pbx-settings-modal.tsx`
  - `/home/overthinker/.codex/skills/react-bootstrap/SKILL.md`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/settings-layout.test.tsx`
  - manual: settings modal content keeps left tab list and bounded right content area.
- Parallel-safe: no

### Task T2
- Goal: AppSidebar Settings button을 modal open flow로 전환하고, route가 변경되지 않는 contract를 테스트한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/app-sidebar.test.tsx`
- Read Context:
  - `frontend/src/features/settings/components/settings-modal.tsx`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/app-sidebar.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx`
  - manual: `/flow/:id`에서 Settings 버튼 클릭 시 URL이 유지되고 modal이 열린다.
- Parallel-safe: no

### Task T3
- Goal: Settings route, settings panel, modal nesting, frontend build 검증을 수행하고 필요한 작은 test 조정을 마무리한다.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/routes/-settings.general.test.tsx`
  - `frontend/src/routes/-settings.sip.test.tsx`
  - `frontend/src/features/settings/components/settings-panel.test.tsx`
  - `frontend/src/features/settings/components/pbx-settings-modal.test.tsx`
- Read Context:
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/routes/settings.sip.tsx`
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/settings/components/pbx-settings-modal.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/settings-layout.test.tsx src/routes/-settings.general.test.tsx src/routes/-settings.sip.test.tsx`
  - `cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx src/features/settings/components/pbx-settings-modal.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- `/settings/general`과 `/settings/sip`는 deep link와 existing tests를 위해 유지한다.
- `zod` 사용 범위는 modal tab/default parsing contract로 제한한다. PBX 입력 validation의 기존 zod flow는 변경하지 않는다.
- Settings modal 내부에서 PBX 추가 modal이 중첩될 수 있으므로 shared `Modal`/`Dialog` open state와 focus behavior를 수동 확인한다.
