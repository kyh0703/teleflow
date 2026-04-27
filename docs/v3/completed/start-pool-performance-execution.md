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
