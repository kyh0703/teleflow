# Register Auth 401 Timeline Challenge

## Goal
- execution timeline에서 REGISTER auth challenge `401/407`를 정상 nonce fetch 단계로 표시해 register group이 실패처럼 보이지 않도록 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-register-auth-401-timeline-challenge.md`
- `docs/v3/completed/timeline-separate-register-and-call-sections.md`
- `docs/v3/completed/track-register-messages-in-execution-log.md`

## Workspace
- Branch: feat/v3-register-auth-401-timeline-challenge
- Base: main
- Isolation: required
- Created by: manual add-feature fallback

## Task Graph
### Task T1
- Goal: register auth challenge `401/407`를 register group status/color 계산에서 failure가 아닌 challenge 단계로 해석한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-17-v3-register-auth-401-timeline-challenge.md`
  - `docs/v3/completed/timeline-separate-register-and-call-sections.md`
  - `docs/v3/completed/track-register-messages-in-execution-log.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/components/execution-timeline.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: register auth challenge timeline contract를 테스트로 고정하고 build를 재검증한다.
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
- `planning`과 `exec-plan` 커맨드가 현재 환경에 없어 scoped plan과 worktree 준비를 수동으로 진행한다.
