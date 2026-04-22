# SIP Number Placeholder Copy

## Goal
- Start/SIP Instance Number input의 `4300` placeholder를 실제 입력값처럼 보이지 않는 안내 문구로 바꾼다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/v3/designs/2026-04-22-v3-sip-number-placeholder-copy.md
- frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
- frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx

## Workspace
- Branch: feat/v3-sip-number-placeholder-copy
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Number input placeholder를 `4300`에서 `Enter SIP number`로 바꾸고 focused test로 고정한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx
- Read Context:
  - docs/v3/designs/2026-04-22-v3-sip-number-placeholder-copy.md
- Checks:
  - cd frontend && ./node_modules/.bin/vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx
  - cd frontend && npm run build
- Parallel-safe: no

## Notes
- 숫자 예시 placeholder는 실제 value처럼 보일 수 있으므로 사용하지 않는다.
- `Enter SIP number`는 현재 `Number`, `Register` 등 영어 UI copy와 어긋나지 않는다.
