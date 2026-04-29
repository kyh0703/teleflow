# Start Local Port Only

## Goal
- Start Properties 수동 로컬 설정에서 IP 입력을 제거하고 포트만 지정하도록 UI와 i18n copy를 정리한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-29-v3-start-local-port-only.md

## Workspace
- Branch: fix/v3-start-local-port-only
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Start Properties local endpoint UI를 포트 단일 입력으로 변경하고 관련 i18n copy를 추가한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
  - frontend/src/lib/i18n/messages.ts
- Read Context:
  - docs/v3/designs/2026-04-29-v3-start-local-port-only.md
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx
- Checks:
  - npm exec vitest -- src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx --run
  - npm run build
- Parallel-safe: no

### Task T2
- Goal: Component test expectations를 갱신해 IP 입력 제거와 i18n 포트 라벨 렌더링을 검증한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx
- Read Context:
  - docs/v3/designs/2026-04-29-v3-start-local-port-only.md
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
  - frontend/src/lib/i18n/messages.ts
- Checks:
  - npm exec vitest -- src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx --run
  - npm run build
- Parallel-safe: no

## Notes
- Start Pool local endpoint UI는 이번 범위에서 변경하지 않는다.
- 기존 데이터 호환을 위해 `localIp` 타입/저장 필드는 제거하지 않는다.
