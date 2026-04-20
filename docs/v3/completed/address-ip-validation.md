# Address IP Validation

## Goal
- `Settings > SIP`의 PBX `Address` 입력에 IPv4 validation을 추가하고 invalid state를 inline으로 드러내서 잘못된 주소를 바로 수정할 수 있게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-address-ip-validation.md`

## Workspace
- Branch: feat/v3-address-ip-validation
- Base: main
- Isolation: required
- Created by: manual add-feature fallback

## Task Graph
### Task T1
- Goal: SIP settings Address 입력에 IPv4 validation, invalid styling, helper copy를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/lib/i18n/messages.ts`
- Read Context:
  - `frontend/src/features/settings/store/app-settings-store.ts`
  - `docs/v3/designs/2026-04-17-v3-address-ip-validation.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: Address validation contract를 테스트로 고정한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/settings/components/settings-panel.test.tsx`
- Read Context:
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/lib/i18n/messages.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- `planning`과 `exec-plan` 커맨드가 현재 환경에 없어 scoped plan과 worktree 준비를 수동으로 진행한다.
