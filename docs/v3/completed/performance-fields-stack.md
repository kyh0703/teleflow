# Performance Fields Stack

## Goal
- Start Pool properties의 Performance 섹션에서 `CPS`, `MAX_CALL`, `CONCURRENCY` 입력을 각각 독립된 행으로 표시한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-03-v3-performance-fields-stack.md
- docs/v3/designs/2026-04-27-v3-start-pool-performance-execution.md
- frontend/src/features/scenario/builder/components/properties/start-pool-properties.tsx

## Workspace
- Branch: fix/v3-performance-fields-stack
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Start Pool Performance controls wrapper를 3열 grid에서 세로 stack layout으로 바꾼다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/components/properties/start-pool-properties.tsx
- Read Context:
  - docs/v3/designs/2026-05-03-v3-performance-fields-stack.md
  - docs/v3/designs/2026-04-27-v3-start-pool-performance-execution.md
- Checks:
  - cd frontend && npm run build
  - manual: Start Pool properties panel에서 `CPS`, `MAX_CALL`, `CONCURRENCY` 입력이 세 행으로 표시되는지 확인
- Parallel-safe: no

## Notes
- 저장 필드(`cps`, `maxCall`, `concurrencyCall`)와 validation/execution contract는 변경하지 않는다.
- label copy는 사용자 요청 범위 밖이므로 그대로 둔다.
