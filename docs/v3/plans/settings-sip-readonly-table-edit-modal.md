# Settings SIP Readonly Table Edit Modal

## Goal
- Settings SIP 설정 목록을 TanStack Table 기반 읽기 전용 table로 전환하고, row double click 시 OverlayKit modal에서만 수정되도록 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-29-v3-settings-sip-readonly-table-edit-modal.md
- docs/v3/completed/sip-pbx-settings-modal.md
- frontend/src/features/settings/components/settings-panel.tsx
- frontend/src/features/settings/components/settings-panel.test.tsx
- frontend/src/features/settings/components/pbx-settings-modal.tsx
- frontend/src/features/settings/store/app-settings-store.ts
- frontend/package.json

## Workspace
- Branch: feat/v3-settings-sip-readonly-table-edit-modal
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `SettingsPanel` SIP list를 TanStack Table 기반 readonly row rendering으로 전환하고 row double click edit modal을 연결한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/settings/components/settings-panel.tsx
- Read Context:
  - docs/v3/designs/2026-04-29-v3-settings-sip-readonly-table-edit-modal.md
  - frontend/src/features/settings/components/pbx-settings-modal.tsx
  - frontend/src/features/settings/store/app-settings-store.ts
  - frontend/src/components/ui/table.tsx
- Checks:
  - cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx
  - cd frontend && npm run build
- Parallel-safe: no

### Task T2
- Goal: SettingsPanel tests를 새 readonly table 및 double click modal edit contract에 맞게 갱신한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/settings/components/settings-panel.test.tsx
- Read Context:
  - frontend/src/features/settings/components/settings-panel.tsx
  - frontend/src/features/settings/components/pbx-settings-modal.test.tsx
  - frontend/src/features/settings/store/app-settings-store.ts
- Checks:
  - cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx src/features/settings/components/pbx-settings-modal.test.tsx
  - cd frontend && npm run build
- Parallel-safe: no

## Notes
- `settings-panel.tsx`와 `settings-panel.test.tsx`가 핵심 shared files라 병렬 task로 분리하지 않는다.
- 삭제 버튼은 action column에 남기고 click propagation을 막아 row double click edit flow와 충돌하지 않게 한다.
- modal confirm 전에는 store update를 호출하지 않는다.
