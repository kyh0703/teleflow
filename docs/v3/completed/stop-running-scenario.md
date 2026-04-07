# Stop Running Scenario

## Goal
- 실행 중인 scenario에서 stop control을 누르면 `StopScenario()` 성공 직후 UI가 바로 running 상태를 벗어나도록 최소 vertical slice를 구현하고 검증 가능한 상태로 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-stop-running-scenario.md
- frontend/src/features/execution/store/execution-store.ts
- frontend/src/features/execution/hooks/use-engine-api.ts
- frontend/src/features/execution/hooks/use-engine-running-sync.ts
- frontend/src/features/execution/components/execution-toolbar.tsx
- frontend/src/features/scenario/builder/components/canvas.tsx
- frontend/src/features/scenario/components/scenario-tree.tsx
- internal/engine/engine.go
- internal/engine/integration_test.go

## Workspace
- Branch: feat/v3-stop-running-scenario
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: execution store에 stop 성공 직후 현재 실행 시각 상태만 정리하는 최소 API를 추가하고, 기존 event/poll 동기화와 충돌하지 않도록 store regression test로 고정한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/store/execution-store.test.ts
- Read Context:
  - docs/v3/designs/2026-04-07-v3-stop-running-scenario.md
  - frontend/src/features/execution/hooks/use-engine-running-sync.ts
  - frontend/src/features/execution/hooks/use-engine-api.ts
- Checks:
  - cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts
- Parallel-safe: no

### Task T2
- Goal: execution toolbar, builder canvas, scenario tree의 stop action이 `StopScenario()` 성공 직후 동일한 store reset 경로를 사용하도록 맞추고 관련 component test를 통과시킨다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/execution/components/execution-toolbar.tsx
  - frontend/src/features/execution/components/execution-toolbar.test.tsx
  - frontend/src/features/scenario/builder/components/canvas.tsx
  - frontend/src/features/scenario/builder/components/canvas.test.tsx
  - frontend/src/features/scenario/components/scenario-tree.tsx
  - frontend/src/features/scenario/components/scenario-tree.test.tsx
- Read Context:
  - frontend/src/features/execution/store/execution-store.ts
  - docs/v3/designs/2026-04-07-v3-stop-running-scenario.md
- Checks:
  - cd frontend && npx vitest run src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx
  - go test ./internal/engine -run TestIntegration_StopScenario -count=1
  - manual: /flow/:id 또는 scenario tree에서 Run 후 Stop을 누르면 버튼과 상태 표시가 바로 running 상태를 벗어나는지 확인
- Parallel-safe: no

## Notes
- action log, sip log, backend stop lifecycle 자체는 이번 slice 범위에서 바꾸지 않는다.
