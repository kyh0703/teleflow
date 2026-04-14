# Start Node Register Auth Badges

## Goal
- Start node summary에서 register/auth 설정을 활성 badge만 보이는 간결한 표현으로 바꾸고, 두 설정을 색상으로 즉시 구분할 수 있게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-start-node-register-auth-badges.md`
- `docs/v3/plans/sip-instance-start-node.md`

## Workspace
- Branch: feat/v3-start-node-register-auth-badges
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Start node summary badge rendering을 단순화해 register/auth가 활성화된 경우에만 `Register`/`Auth` badge를 노출하고, 각 badge에 구분되는 색상 스타일을 부여한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-14-v3-start-node-register-auth-badges.md`
  - `frontend/src/components/ui/badge.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: node test를 보강해 간결한 badge copy, 조건부 visibility, 색상 클래스 계약을 고정하고 build 회귀를 확인한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `docs/v3/designs/2026-04-14-v3-start-node-register-auth-badges.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `cd frontend && npm run build`
  - `manual: builder Start node badge가 Register/Auth만 보이고 서로 다른 색으로 구분되는지 확인`
- Parallel-safe: no

## Notes
- runtime execution header badge는 이번 slice 범위 밖이므로 건드리지 않는다.
- register/auth 비활성 상태를 별도 `Off` badge로 남기지 않고 summary noise를 줄이는 방향으로 고정한다.
