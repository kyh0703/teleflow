# Scenario Grouped Execution Timeline

## Goal
- execution timeline이 최근 scenario run history를 보존하고, 사용자가 scenario별로 run을 선택한 뒤 해당 run 안의 call timeline만 볼 수 있게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-09-v3-scenario-grouped-execution-timeline.md`
- `docs/v3/designs/2026-04-09-v3-timeline-current-scenario-run.md`
- `frontend/src/features/execution/types/execution.ts`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/execution/components/execution-timeline.tsx`

## Workspace
- Branch: feat/v3-scenario-grouped-execution-timeline
- Base: main
- Isolation: required
- Created by: `exec-plan` via `git-worktree`

## Task Graph
### Task T1
- Goal: execution store를 scenario run history 기준으로 바꾸고, timeline UI에 scenario run selector를 추가해 선택된 run의 call 목록과 ladder만 보이게 하며 관련 regression test를 맞춘다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-scenario-grouped-execution-timeline.md`
  - `docs/v3/designs/2026-04-09-v3-timeline-current-scenario-run.md`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `internal/engine/events.go`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
  - `manual: scenario A 실행 후 scenario B를 실행했을 때 selector에 두 run이 모두 보이고, B가 기본 선택되며 A를 다시 선택하면 A run의 call 목록과 ladder가 복원되는지 확인`
- Parallel-safe: no

## Notes
- 첫 slice는 앱 세션 동안의 in-memory history만 다룬다.
- scenario 표시 이름은 action log의 `scenarioName`을 우선 사용하고, 없으면 `scenarioId` fallback으로 닫는다.
- 기존 call-id grouping과 ladder row 표현은 선택된 run 내부에서만 유지한다.
