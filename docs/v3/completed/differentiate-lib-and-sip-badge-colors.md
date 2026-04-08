# Differentiate LIB And SIP Badge Colors

## Goal
- execution log에서 `LIB`와 `SIP` source badge를 서로 다른 색으로 렌더링하고, 그 시각 계약을 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-differentiate-lib-and-sip-badge-colors.md`
- `docs/v3/designs/2026-04-08-v3-footer-sip-log-label-and-format.md`

## Workspace
- Branch: feat/v3-differentiate-lib-and-sip-badge-colors
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Task ID: `T1`
- Goal: execution log badge style mapping을 조정해 `LIB`와 `SIP`를 서로 다른 색으로 렌더링하고, component test로 그 차이를 고정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-log.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-differentiate-lib-and-sip-badge-colors.md`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-log.test.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/components/execution-log.test.tsx`
  - `cd frontend && npm run build`
  - `manual: scenario 실행 후 footer execution log에서 LIB badge와 SIP badge가 서로 다른 색으로 보이는지 확인`
- Parallel-safe: no

## Notes
- 구현은 primary repo root에서 시작하지 않고, `exec-plan`이 준비한 linked worktree 안에서만 진행한다.
- `ACTION`, `BACKEND` badge와 SIP message text formatting은 이 plan 범위에 포함하지 않는다.
