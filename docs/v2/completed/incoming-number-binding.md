# Incoming Number Binding

## Goal
- `INCOMING` 이벤트를 SIP Instance DN 결합에서 분리해 DN 변경에도 실행이 깨지지 않게 하고, 번호/timeout을 직접 입력하는 실제 incoming filter 동작까지 한 번에 맞춘다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-incoming-number-binding.md`
- `docs/v2/designs/2026-04-01-v2-flow-run-instance-inference.md`

## Workspace
- Branch: feat/v2-incoming-number-binding
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: backend parser/executor에서 `INCOMING.number`를 DN ownership 추론과 분리하고 실제 incoming caller filter + timeout semantics를 구현한 뒤 관련 engine regression test를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/graph_test.go`
  - `internal/engine/integration_test.go`
  - `internal/engine/executor_test.go`
- Read Context:
  - `internal/engine/instance_manager.go`
  - `docs/v2/designs/2026-04-01-v2-incoming-number-binding.md`
- Checks:
  - `go test ./internal/engine -run "TestParseScenario|TestExecuteIncoming"`
  - `go test ./internal/engine`
- Parallel-safe: no

### Task T2
- Goal: frontend builder에서 `INCOMING` 번호/DN 결합을 제거하고 node card에서 number + timeout inline 편집 및 validation/assignment 규칙을 갱신한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `docs/v2/designs/2026-04-01-v2-incoming-number-binding.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 이번 slice는 `INCOMING.number`를 “실행 필터”로 되돌리고, 소속 instance는 그래프 연결만 신뢰한다.
- 최근 `builder-event-node-properties-removal` plan과 겹치는 UX 영역이 있지만, 여기서는 사용자 버그와 실행 semantics fix를 우선한다.
