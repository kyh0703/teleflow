# Surface Scenario Failure Reason In Execution Log And Toolbar

## Goal
- command failure reason을 execution log에 남기고, scenario failed 상태를 frontend가 보존해서 사용자가 즉시 실패 원인을 읽을 수 있게 한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-06-v3-surface-scenario-failure-reason-in-execution-log-and-toolbar.md
- internal/engine/executor.go
- internal/engine/events.go
- frontend/src/features/execution/store/execution-store.ts
- frontend/src/features/execution/store/execution-store.test.ts
- frontend/src/features/execution/components/execution-log.tsx

## Workspace
- Branch: feat/v3-surface-scenario-failure-reason
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend command failure를 error action log로 남기고 관련 regression test를 추가한다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/executor.go
  - internal/engine/executor_test.go
- Read Context:
  - docs/v3/designs/2026-04-06-v3-surface-scenario-failure-reason-in-execution-log-and-toolbar.md
  - internal/engine/events.go
- Checks:
  - go test ./internal/engine -run "Test.*" -count=1
- Parallel-safe: no

### Task T2
- Goal: frontend execution store가 failed 상태와 scenarioError를 유지하도록 바꾸고 관련 UI/store tests를 맞춘다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/store/execution-store.test.ts
  - frontend/src/features/execution/components/execution-log.test.tsx
  - frontend/src/features/execution/components/execution-toolbar.test.tsx
- Read Context:
  - frontend/src/features/execution/components/execution-log.tsx
  - frontend/src/features/execution/components/execution-toolbar.tsx
  - frontend/src/features/execution/types/execution.ts
- Checks:
  - npm --prefix frontend test -- execution-store execution-log execution-toolbar
- Parallel-safe: no

## Notes
- 최소 slice는 새 전용 UI를 만들지 않고 existing log/status surface만 활용한다.
