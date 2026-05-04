# Persist Run Result Summary

## Goal
- Run 종료 후 execution status는 idle로 돌아가도 마지막 run outcome, 실패 노드, 실패 사유를 새 run 또는 explicit reset 전까지 확인 가능하게 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-04-v3-persist-run-result-summary.md
- docs/v3/designs/2026-04-06-v3-surface-scenario-failure-reason-in-execution-log-and-toolbar.md
- docs/v3/designs/2026-04-08-v3-return-ui-to-idle-after-scenario-cleanup.md
- docs/v3/designs/2026-04-09-v3-timeline-current-scenario-run.md
- frontend/src/features/execution/store/execution-store.ts
- frontend/src/features/execution/types/execution.ts
- frontend/src/features/execution/components/execution-toolbar.tsx
- frontend/src/features/execution/components/execution-log.tsx
- frontend/src/features/scenario/builder/components/canvas.tsx

## Workspace
- Branch: fix/v3-persist-run-result-summary
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: execution store에 마지막 run result source of truth를 추가하고 completed/failed/engine sync idle 경로에서 결과 스냅샷이 보존되도록 한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/execution/types/execution.ts
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/store/execution-store.test.ts
- Read Context:
  - docs/v3/designs/2026-05-04-v3-persist-run-result-summary.md
  - docs/v3/designs/2026-04-06-v3-surface-scenario-failure-reason-in-execution-log-and-toolbar.md
  - frontend/src/features/execution/hooks/use-engine-running-sync.ts
- Checks:
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/store/execution-store.test.ts`
  - `npm --prefix frontend run build`
- Parallel-safe: no

### Task T2
- Goal: toolbar와 execution log가 idle 상태에서도 마지막 run summary, 실패 노드, 실패 사유를 고정 표시하게 한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/execution/components/execution-toolbar.tsx
  - frontend/src/features/execution/components/execution-toolbar.test.tsx
  - frontend/src/features/execution/components/execution-log.tsx
  - frontend/src/features/execution/components/execution-log.test.tsx
- Read Context:
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/types/execution.ts
  - docs/v3/designs/2026-05-04-v3-persist-run-result-summary.md
- Checks:
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/components/execution-toolbar.test.tsx src/features/execution/components/execution-log.test.tsx`
  - `npm --prefix frontend run build`
- Parallel-safe: no

### Task T3
- Goal: canvas node execution progress가 마지막 실패/완료 snapshot을 새 run 시작 전까지 유지하고, 새 run/reset 시 이전 표시가 섞이지 않게 한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/components/canvas.tsx
  - frontend/src/features/scenario/builder/components/canvas.test.tsx
  - frontend/src/features/scenario/builder/lib/execution-progress.ts
  - frontend/src/features/scenario/builder/lib/execution-progress.test.ts
- Read Context:
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/types/execution.ts
  - frontend/src/features/scenario/builder/components/nodes/node-shell.tsx
- Checks:
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/lib/execution-progress.test.ts`
  - `npm --prefix frontend run build`
- Parallel-safe: no

### Task T4
- Goal: last run result 변경의 통합 회귀 검증을 실행하고 UI clear/new-run 계약의 수동 확인 지점을 정리한다.
- Depends on:
  - T2
  - T3
- Write Scope:
  - none
- Read Context:
  - docs/v3/plans/persist-run-result-summary.md
  - frontend/src/features/execution/store/execution-store.test.ts
  - frontend/src/features/execution/components/execution-toolbar.test.tsx
  - frontend/src/features/execution/components/execution-log.test.tsx
  - frontend/src/features/scenario/builder/components/canvas.test.tsx
- Checks:
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-toolbar.test.tsx src/features/execution/components/execution-log.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/lib/execution-progress.test.ts`
  - `npm --prefix frontend run build`
  - manual: 성공 run 종료 후 Run 버튼은 활성화되고 last completed summary가 남는다.
  - manual: 실패 run 종료 후 failed node와 failure reason이 새 run 시작 전까지 남는다.
- Parallel-safe: no

## Notes
- `status`는 실행 제어용 현재 상태로 유지하고, post-run inspection은 별도 `lastRunResult` snapshot으로 분리한다.
- Stop 또는 explicit reset은 사용자가 의도한 clear 동작으로 취급한다.
- 새 run 시작 시 이전 snapshot은 지우고 현재 run의 node/instance state만 다시 쌓는다.
