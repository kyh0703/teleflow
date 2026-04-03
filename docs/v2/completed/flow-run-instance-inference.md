# Flow Run Instance Inference

## Goal
- 저장 payload에 `sipInstanceId`가 없어도 `/flow` 실행 시 backend가 valid SIP instance chain을 추론해 `missing sipInstanceId` parse error가 나지 않게 한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-flow-run-instance-inference.md`

## Workspace
- Branch: feat/v2-flow-run-instance-inference
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend `ParseScenario`가 저장된 `sipInstanceId` 없이도 direct SIP instance edge와 command/event chain에서 ownership을 추론하도록 수정하고 regression tests를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/graph.go`
  - `internal/engine/graph_test.go`
- Read Context:
  - `docs/v2/designs/2026-04-01-v2-flow-run-instance-inference.md`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
- Checks:
  - `go test ./internal/engine/...`
- Parallel-safe: no

### Task T2
- Goal: frontend assignment 테스트가 backend inference 계약과 어긋나지 않는지 고정하고 전체 frontend build를 다시 검증한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
- Read Context:
  - `internal/engine/graph.go`
  - `internal/engine/graph_test.go`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/instance-assignment.test.ts`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- frontend 저장 포맷을 되돌리지 말고 backend parse inference를 최소 범위로 보강한다.
