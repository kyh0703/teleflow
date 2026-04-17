# Start SIP Panel DN/PBX Copy Cleanup

## Goal
- Start SIP 속성 패널에서 섹션 제목을 `DN 설정`, `PBX 설정`으로 맞추고 description 없이 더 간결한 UI로 정리한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-start-sip-panel-dn-pbx-copy-cleanup.md`

## Workspace
- Branch: feat-v3-start-sip-panel-dn-pbx-copy-cleanup
- Base: main
- Isolation: unavailable in current environment
- Created by: manual add-feature fallback

## Task Graph
### Task T1
- Goal: Start SIP 속성 패널의 섹션 제목과 번역 타입을 새 copy contract로 정리한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/lib/i18n/messages.ts`
- Read Context:
  - `docs/v3/designs/2026-04-17-v3-start-sip-panel-dn-pbx-copy-cleanup.md`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

### Task T2
- Goal: 패널에서 description 렌더링을 제거하고 테스트를 새 제목 기준으로 갱신한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Read Context:
  - `frontend/src/lib/i18n/messages.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- `planning`/`exec-plan` 커맨드가 현재 환경에 없어 수동 handoff로 대체했다.
- 최종 구현에서는 Start 속성 패널 제목을 `DN 설정`, `PBX 설정`으로 정리했고, 관련 테스트 기대값을 갱신했다.
