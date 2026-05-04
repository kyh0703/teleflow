---
feature: persist-run-result-summary
status: plan_ready
created_at: 2026-05-04T11:32:12+09:00
---

# Persist Run Result Summary

## Goal

- Run이 성공/실패 후 idle로 돌아가더라도 사용자가 마지막 실행 결과, 실패 노드, 실패 사유를 확인할 수 있게 고정 표시한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-surface-scenario-failure-reason-in-execution-log-and-toolbar.md`
  - `docs/v3/designs/2026-04-08-v3-return-ui-to-idle-after-scenario-cleanup.md`
  - `docs/v3/designs/2026-04-09-v3-timeline-current-scenario-run.md`
- Existing system facts:
  - `frontend/src/features/execution/store/execution-store.ts`는 `scenario:completed`와 `scenario:stopped`에서 `resetExecutionVisualState`를 호출해 `status`, `activeScenarioId`, `nodeStates`, `instanceStates`, `edgeAnimations`, `scenarioError`를 즉시 지운다.
  - `syncEngineRunningState(false, ...)`도 `status === 'running'`이면 동일 reset을 실행한다.
  - 실패 이벤트는 현재 `status = failed`와 `scenarioError`를 보존하지만, 이후 running sync나 새 run reset 경로에서 확인 가능한 마지막 run 결과 스냅샷은 없다.
  - `ExecutionToolbar`, `ExecutionLog`, canvas node execution progress는 store의 현재 상태만 소비한다. 현재 상태가 idle로 돌아가면 성공/실패 원인을 별도 summary로 설명할 source of truth가 없다.
- Bug brief:
  - `P1 | 개선 | Run 결과가 오래 남지 않음 | 실패/성공 원인 확인 전에 상태가 idle로 돌아가 신뢰도 낮음`
  - `마지막 run summary, 실패 노드, 실패 사유 고정 표시`
- Reproduction:
  - 시나리오를 실행한다.
  - 성공 완료 또는 실패 직후 toolbar/canvas/log를 확인한다.
  - cleanup 또는 engine running sync가 들어오면 상태가 idle로 돌아가고 마지막 결과를 즉시 해석하기 어렵다.
- Expected vs Actual:
  - Expected: UI는 새 run 시작 또는 명시적 reset 전까지 마지막 run outcome, 완료/실패 시각, 실패 노드, 실패 사유를 계속 보여준다.
  - Actual: 현재 execution visual state가 idle로 reset되면서 사용자가 원인을 확인하기 전에 결과 맥락이 사라진다.
- Suspected Cause:
  - store가 "현재 엔진 실행 여부"와 "마지막 run 결과"를 같은 visual state에 묶어 관리한다.
  - idle 전환 함수가 node/instance/error 상태까지 모두 지우기 때문에 post-run inspection 상태가 없다.
- Regression Risk:
  - idle 전환을 막으면 기존 "run 종료 후 버튼이 Stop에서 Run으로 돌아오는" 계약이 깨질 수 있다.
  - nodeStates를 영구 보존하면 새 run 시작 시 이전 run의 node 상태가 섞일 수 있다.
  - 실패 사유 표시를 toolbar/log/canvas에 중복 구현하면 store 계약이 갈라질 수 있다.

## Plan Handoff
### Scope for Planning
- execution store에 마지막 run 결과 스냅샷을 추가한다.
  - outcome: `completed` 또는 `failed`
  - scenarioId, finishedAt, failedNodeId, failureReason
  - 마지막 nodeStates/instanceStates 요약 또는 최소한 failed node를 찾을 수 있는 snapshot
- `scenario:completed`, `scenario:failed`, `syncEngineRunningState(false, ...)` 경로에서 idle 전환과 last result 기록을 분리한다.
- 새 run 시작과 explicit reset은 last result를 명확히 지우거나 대체한다.
- Execution UI에 마지막 run summary를 고정 표시한다.
  - toolbar: idle이어도 마지막 outcome badge/short reason을 볼 수 있어야 한다.
  - log header 또는 visible summary area: 실패 노드와 failure reason을 확인할 수 있어야 한다.
  - canvas node state: 새 run 시작 전까지 실패 노드 표시가 사라지지 않아야 한다. 단, Run 버튼 상태는 idle 기준을 유지한다.
- regression test로 completed/failed/sync idle 경로에서 last result가 보존되고 새 run/reset에서 정리되는 계약을 고정한다.

### Success Criteria
- 성공 run 종료 후 status는 idle로 돌아가도 마지막 run summary가 completed로 남는다.
- 실패 run 종료 후 status는 idle 또는 failed 상태 전환과 무관하게 failure reason과 failed node가 확인 가능하다.
- engine running sync가 뒤늦게 `false`를 반환해도 마지막 실패/성공 결과 스냅샷을 지우지 않는다.
- 새 run 시작 시 이전 summary와 node snapshot이 섞이지 않는다.
- Stop/manual reset은 기존 사용자가 기대하는 clear 동작을 유지한다.

### Non-Goals
- backend event schema 변경
- 과거 run history browser 추가
- 여러 run 비교 UI 추가
- cleanup 완료/실패 원인 자체 수정
- SIP 실패 원인 진단 로직 변경

### Open Questions
- 없음. 현재 요구는 last run inspection state 추가로 닫힌다.

### Suggested Validation
- `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-toolbar.test.tsx src/features/execution/components/execution-log.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `npm --prefix frontend run build`
- manual: 성공 run 종료 후 Run 버튼은 다시 활성화되고, 마지막 결과 summary는 새 run 시작 전까지 남는지 확인한다.
- manual: 실패 run 종료 후 실패 노드와 failure reason이 toolbar/log/canvas에서 확인 가능한지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.test.tsx`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-log.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/types/execution.ts`
- Likely sequential dependencies:
  - store/types에서 last result source of truth를 먼저 고정한 뒤 toolbar/log/canvas 표시와 tests를 맞춘다.
