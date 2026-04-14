# Event Wait Unlimited When Timeout Empty

## Goal
- event timeout의 현재 10초 fallback 계약을 재정의하되, wait-type event의 blank timeout 허용과 `Timeout` delay event의 explicit timeout 요구를 구분해 안전하게 구현하고 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-event-wait-unlimited-when-timeout-empty.md`

## Workspace
- Branch: feat/v3-event-wait-unlimited-when-timeout-empty
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: event type별 timeout semantics를 고정해 wait-type event는 blank timeout을 허용할지, `Timeout` event는 explicit timeout을 유지할지 parser/runtime 기준을 먼저 정리한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/graph_test.go`
  - `internal/engine/executor_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-14-v3-event-wait-unlimited-when-timeout-empty.md`
  - `internal/pkg/eventhandler/handler.go`
- Checks:
  - `go test ./internal/engine -run "TestParseScenario|TestExecuteWaitSIPEvent" -count=1`
- Parallel-safe: no

### Task T2
- Goal: frontend에서 blank timeout UI/validation/default injection을 backend 계약과 맞추고, event node 편집 경험과 테스트를 갱신한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/event-defaults.ts`
  - `frontend/src/features/scenario/builder/lib/event-defaults.test.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `docs/v3/designs/2026-04-14-v3-event-wait-unlimited-when-timeout-empty.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/event-defaults.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

### Task T3
- Goal: end-to-end behavior를 검증해 blank timeout wait event가 무한 대기/stop cleanup/failure branching과 충돌하지 않는지 확인한다.
- Depends on:
  - T2
- Write Scope:
  - `internal/engine/integration_test.go`
  - 필요한 경우 관련 helper/test fixture
- Read Context:
  - `internal/engine/engine.go`
  - `internal/engine/integration_test.go`
- Checks:
  - `go test ./internal/engine -run "TestIntegration_EventTimeout" -count=1`
  - `manual: timeout을 비운 wait event scenario가 무기한 대기하다 stop으로 정상 종료되는지 확인`
- Parallel-safe: no

## Notes
- `Timeout` event를 blank timeout에서 무한 딜레이로 바꾸는 것은 위험하므로 기본 plan 범위에서 제외한다.
- 이 feature는 “기본 10초를 지운다”보다 “blank timeout semantics를 event type별로 다시 정의한다”가 정확한 범위다.
