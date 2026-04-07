# Stop Button Resets To Idle After Stop

## Goal
- stop 버튼을 눌렀을 때 frontend 실행 UI가 poll race에 다시 덮이지 않고 즉시 idle 상태로 안정적으로 돌아오게 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-stop-button-resets-to-idle-after-stop.md
- docs/v3/completed/stop-running-scenario.md
- frontend/src/features/execution/store/execution-store.ts
- frontend/src/features/execution/hooks/use-engine-running-sync.ts
- frontend/src/features/execution/components/execution-toolbar.tsx
- frontend/src/features/scenario/builder/components/canvas.tsx
- frontend/src/features/scenario/components/scenario-tree.tsx

## Workspace
- Branch: feat/v3-stop-button-resets-idle-after-stop
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: stop 직후 frontend execution state를 다시 running으로 되돌리는 polling race를 store/hook 레벨에서 막고 regression test로 고정한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/store/execution-store.test.ts
  - frontend/src/features/execution/hooks/use-engine-running-sync.ts
- Read Context:
  - docs/v3/designs/2026-04-07-v3-stop-button-resets-to-idle-after-stop.md
  - docs/v3/completed/stop-running-scenario.md
  - frontend/src/features/execution/hooks/use-engine-api.ts
- Checks:
  - cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts
- Parallel-safe: no

### Task T2
- Goal: execution toolbar, builder canvas, scenario tree가 같은 stop-after-success idle reset 규칙을 사용하도록 맞추고 UI regression test를 통과시킨다.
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
  - frontend/src/features/execution/hooks/use-engine-running-sync.ts
  - docs/v3/designs/2026-04-07-v3-stop-button-resets-to-idle-after-stop.md
- Checks:
  - cd frontend && npx vitest run src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx
  - cd frontend && npm run build
  - manual: /flow/:id 와 scenario tree에서 Run 후 Stop을 눌렀을 때 버튼과 status badge가 바로 idle로 내려가고 다시 running으로 튀지 않는지 확인
- Parallel-safe: no

## Notes
- 이번 slice는 backend stop semantics 변경이 아니라 frontend stop-after-success 상태 보정에만 집중한다.
