# Start SIP Panel Copy Simplification

## Goal
- Start SIP 속성 패널의 섹션 제목을 요청한 라벨로 단순화하고 설명 문구를 제거해 더 짧고 직접적인 UI로 정리한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-15-start-sip-panel-copy-simplification.md`

## Workspace
- Branch: `feat/v3-start-sip-panel-copy-simplification`
- Base: `main`
- Isolation: required
- Created by: manual scoped planning handoff

## Task Graph
### Task T1
- Goal: Start SIP 속성 패널의 제목/설명 copy를 단순화한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-15-start-sip-panel-copy-simplification.md`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Checks:
  - `cd frontend && ./node_modules/.bin/vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `cd frontend && npm run build`
  - manual: Start SIP 속성 패널에서 설명 문구 제거와 새 제목 라벨 확인
- Parallel-safe: no

### Task T2
- Goal: 변경된 copy contract를 테스트에 반영한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Read Context:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Checks:
  - `cd frontend && ./node_modules/.bin/vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- Parallel-safe: no

## Notes
- 범위는 Start SIP 속성 패널의 section title/description copy만 다룬다.
