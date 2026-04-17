# Timeline Separate Register and Call Sections

## Goal
- Execution Timeline에서 REGISTER 흐름과 통화 흐름을 별도 섹션으로 분리해 읽기 쉽게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-timeline-separate-register-and-call-sections.md`

## Workspace
- Branch: feat-v3-timeline-separate-register-and-call-sections
- Base: main
- Isolation: unavailable in current environment
- Created by: manual add-feature fallback

## Task Graph
### Task T1
- Goal: timeline group 모델에 register/call 분류를 추가하고 REGISTER trace를 별도 섹션으로 노출한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-17-v3-timeline-separate-register-and-call-sections.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/components/execution-timeline.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: 섹션 분리 후 selection/detail contract를 테스트로 고정한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Read Context:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- `planning`/`exec-plan` 커맨드가 현재 환경에 없어 수동 handoff로 대체했다.
- 최종 구현에서는 REGISTER-only group을 `Register` 섹션으로 분리하고, `messageType` 없는 REGISTER trace도 같은 규칙으로 분류되도록 회귀 테스트를 추가했다.
