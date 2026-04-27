# SIP PBX Settings Modal

## Goal
- SIP 설정의 PBX 추가 흐름을 `overlay-kit` 모달 기반으로 바꿔, 확인을 누른 시점에만 새 PBX 설정이 저장되도록 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-27-v3-sip-pbx-settings-modal.md
- frontend/src/features/settings/components/settings-panel.tsx
- frontend/src/features/settings/store/app-settings-store.ts
- frontend/src/components/modal/confirm-modal.tsx
- frontend/src/components/modal/text-input-modal.tsx

## Workspace
- Branch: feat/v3-sip-pbx-settings-modal
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: PBX 설정 입력을 받는 `overlay-kit` modal helper를 추가한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/components/modal/pbx-settings-modal.tsx
- Read Context:
  - frontend/src/components/modal/modal.tsx
  - frontend/src/components/modal/confirm-modal.tsx
  - frontend/src/components/modal/text-input-modal.tsx
  - frontend/src/features/settings/store/app-settings-store.ts
  - frontend/src/features/settings/components/settings-panel.tsx
- Checks:
  - cd frontend && npx tsc --noEmit
- Parallel-safe: yes

### Task T2
- Goal: SettingsPanel 추가 버튼을 modal confirm 경로로 연결하고, 확인된 값만 store에 추가한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/settings/components/settings-panel.tsx
  - frontend/src/features/settings/store/app-settings-store.ts
- Read Context:
  - frontend/src/components/modal/pbx-settings-modal.tsx
  - frontend/src/features/settings/components/settings-panel.test.tsx
  - frontend/src/lib/i18n/messages.ts
- Checks:
  - cd frontend && npx vitest run src/features/settings/components/settings-panel.test.tsx
  - cd frontend && npx tsc --noEmit
- Parallel-safe: no

### Task T3
- Goal: SettingsPanel 테스트를 보강해 추가 modal의 confirm/cancel 저장 시점을 고정한다.
- Depends on:
  - T2
- Write Scope:
  - frontend/src/features/settings/components/settings-panel.test.tsx
- Read Context:
  - frontend/src/features/settings/components/settings-panel.tsx
  - frontend/src/components/modal/pbx-settings-modal.tsx
- Checks:
  - cd frontend && npx vitest run src/features/settings/components/settings-panel.test.tsx
- Parallel-safe: no

## Notes
- `addPbxInstance`가 현재 빈 기본값만 생성하므로, 구현 중 confirmed modal payload를 한 번에 저장하려면 store action signature를 확장하거나 `addPbxInstance()` 직후 `updatePbxInstance()`를 같은 handler에서 호출해야 한다. 저장 시점 명확성을 위해 modal 확인 전에는 어떤 store action도 호출하지 않는다.
- `frontend/src/lib/i18n/messages.ts`는 shared copy 파일이므로 가능하면 기존 copy와 local fallback을 우선 사용하고, 꼭 필요한 경우 T2에서만 함께 수정한다.
