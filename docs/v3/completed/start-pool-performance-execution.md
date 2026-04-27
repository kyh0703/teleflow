# Start Pool Performance Execution

## Goal
- DN range 기반 Start Pool 노드를 추가해 하나의 local SIP port로 range REGISTER와 CPS/MAX_CALL/CONCURRENCY_CALL 기반 MakeCall 성능 실행을 구현하고 검증한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-27-v3-start-pool-performance-execution.md
- docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md
- docs/v3/designs/2026-04-24-v3-start-node-pbx-required-fields.md
- docs/v1/research/v1.4-core-call-stability/performance-ready-baseline.md

## Workspace
- Branch: feat/v3-start-pool-performance-execution
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend parser/runtime이 `startPool`을 instance source로 읽고 DN range, local endpoint override, one-port pool registration, CPS scheduler를 실행하게 만든다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/graph.go
  - internal/engine/engine.go
  - internal/engine/instance_manager.go
  - internal/engine/executor.go
  - internal/engine/graph_test.go
- Read Context:
  - docs/v3/designs/2026-04-27-v3-start-pool-performance-execution.md
  - internal/engine/register_test.go
  - internal/engine/instance_manager_test.go
  - internal/engine/executor.go
- Checks:
  - go test ./internal/engine -run 'TestParseScenario_StartPool|TestParseScenario_StartPoolRejectsInvalidRange|TestClonePoolChainInjectsSourceDNAndUniqueCallID'
  - go test ./internal/engine/...
- Parallel-safe: no

### Task T2
- Goal: frontend builder에 `Start Pool` node type, palette item, node summary, properties form, Start/StartPool local endpoint persistence를 추가한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/types/scenario.ts
  - frontend/src/features/scenario/builder/components/canvas.tsx
  - frontend/src/features/scenario/builder/components/node-palette.tsx
  - frontend/src/features/scenario/builder/components/nodes/
  - frontend/src/features/scenario/builder/components/properties/
  - frontend/src/features/scenario/builder/components/properties-panel.tsx
  - frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts
  - frontend/src/features/scenario/components/scenario-tree.tsx
- Read Context:
  - frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
  - frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts
- Checks:
  - cd frontend && npm run build
- Parallel-safe: no

### Task T3
- Goal: frontend assignment/validation이 `startPool`을 Start source로 취급하고 range/performance/PBX/local endpoint 오류를 검증하게 한다.
- Depends on:
  - T2
- Write Scope:
  - frontend/src/features/scenario/builder/lib/instance-assignment.ts
  - frontend/src/features/scenario/builder/lib/validation.ts
  - frontend/src/features/scenario/builder/lib/validation.test.ts
- Read Context:
  - frontend/src/features/scenario/builder/types/scenario.ts
  - frontend/src/features/scenario/builder/lib/validation.ts
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts
  - cd frontend && npm run build
- Parallel-safe: no

### Task T4
- Goal: integrated regression을 실행하고 StartPool manual scenario 기준으로 남은 handoff 메모를 정리한다.
- Depends on:
  - T1
  - T2
  - T3
- Write Scope:
  - docs/v3/plans/start-pool-performance-execution.md
- Read Context:
  - docs/v3/designs/2026-04-27-v3-start-pool-performance-execution.md
- Checks:
  - go test ./internal/engine/...
  - go test ./internal/binding/... ./internal/pkg/eventhandler/...
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts
  - cd frontend && npm run build
- Parallel-safe: no

## Notes
- 구현은 primary repo root가 아니라 `exec-plan`이 만든 linked worktree에서만 진행한다.
- StartPool auth/registerAuth, `MAX_LINE`, `CALL_SEC`, 별도 SQLite table은 의도적으로 제외한다.

## Execution
- Status: implemented in linked worktree `.worktrees/feat-v3-start-pool-performance-execution`.
- Backend: `startPool` graph parsing, DN range expansion, one-port pool registration, CPS pacing, MAX_CALL cap, CONCURRENCY_CALL throttle, and MakeCall source DN round-robin were added.
- Frontend: Start Pool palette/node/properties, PBX snapshot persistence, local endpoint fields, and builder validation were added.
- Verification:
  - `go test ./internal/engine/...`
  - `go test ./internal/binding/... ./internal/pkg/eventhandler/...`
  - `npm --prefix frontend exec vitest run src/features/scenario/builder/lib/validation.test.ts`
  - `npm --prefix frontend run build`
- Final review fixes:
  - Start Pool REGISTER now starts keepalive loops when the pool has executable chains and forwards keepalive failures into scenario failure handling.
  - Start Pool call workers now cancel and join before returning on StopScenario or first call error.
  - Backend and frontend validation now reject overlapping Start DN / Start Pool DN ranges.
  - Backend and frontend validation now reject oversized Start Pool ranges before expanding DNs.
  - Start Pool scheduling now stops launching new calls as soon as the first worker fails.
  - Cleanup now unregisters pool transactions with bounded parallelism and a shared deadline.
  - Backend and frontend validation now cap `MAX_CALL` and `CONCURRENCY_CALL` before runtime allocation.
  - `CONCURRENCY_CALL` now holds a slot until the generated call ID leaves the active session store, so it caps active call lifecycle instead of only chain worker count.
  - Outbound MakeCall setup failures now delete and close the active dialog so Start Pool active-call slots cannot be stranded.
  - Backend parsing now rejects non-integer Start Pool controls and invalid custom local ports instead of silently coercing them.
  - Frontend validation now uses strict integer parsing for Start Pool controls and local ports.
  - Start Pool and Start Node property forms now preserve malformed numeric input instead of silently transforming it into a different valid number.
  - Start Pool DN property fields now preserve malformed input and backend DN range parsing rejects signed or non-digit DNs.
  - DN range expansion now preserves the entered `startDn` width so unequal-width ranges do not mutate the first DN or miss overlap checks.
  - Pool unregister cleanup now keeps per-DN transaction metadata so failure logs name the actual DN.
  - Instance creation now reserves custom local endpoints and makes auto allocation skip reserved custom ports before listeners start.
  - New Start Pool UI files are included in the tracked diff.
