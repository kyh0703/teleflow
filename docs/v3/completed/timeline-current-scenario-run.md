# Timeline Current Scenario Run

## Goal
- execution timeline이 새 scenario run 시작 시 이전 run SIP call group을 끌고 오지 않고, 현재 실행한 scenario의 call 흐름만 바로 확인되도록 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-09-v3-timeline-current-scenario-run.md`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/execution/components/execution-timeline.tsx`

## Workspace
- Branch: fix/v3-timeline-current-scenario-run
- Base: main
- Isolation: required
- Created by: `exec-plan` via `git-worktree`

## Task Graph
### Task T1
- Goal: `scenario:started`를 timeline run 경계로 고정해서 새 run 시작 시 timeline source를 reset하고, component/store regression test까지 current-run visibility 계약으로 맞춘다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-timeline-current-scenario-run.md`
  - `docs/v3/designs/2026-04-08-v3-auto-open-execution-footer-on-run.md`
  - `docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
  - `manual: scenario A 실행으로 timeline에 call이 쌓인 뒤 scenario B를 실행했을 때 Calls 목록이 B run 기준으로 다시 시작되고, 이전 run call이 남지 않는지 확인`
- Parallel-safe: no

## Notes
- 이번 slice는 timeline visibility만 current run 기준으로 정리한다.
- execution log 누적 정책이나 backend payload contract 확장은 포함하지 않는다.
