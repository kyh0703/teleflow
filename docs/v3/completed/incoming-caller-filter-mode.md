# Incoming Caller Filter Mode

## Goal
- `INCOMING` 이벤트를 `any caller`와 `specific caller number` 두 모드로 명시적으로 설정할 수 있게 만들고, legacy `number` 데이터 호환을 유지한 채 builder UX와 runtime semantics를 일치시킨다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-10-v3-incoming-caller-filter-mode.md`
- `docs/v2/completed/incoming-number-binding.md`

## Workspace
- Branch: feat/v3-incoming-caller-filter-mode
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: backend parser/executor에서 `INCOMING` match mode와 legacy compatibility 규칙을 고정하고, wildcard/exact-caller/mismatch 동작을 regression test로 검증한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/graph_test.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-10-v3-incoming-caller-filter-mode.md`
  - `docs/v2/completed/incoming-number-binding.md`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
- Checks:
  - `go test ./internal/engine -run "TestMatchesIncomingNumber|TestParseScenario|TestExecuteIncoming" -count=1`
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: builder에서 `INCOMING` match mode UI, optional caller-number field, summary/copy, validation을 backend 계약과 동일하게 맞추고 frontend tests를 갱신한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
- Read Context:
  - `docs/v3/designs/2026-04-10-v3-incoming-caller-filter-mode.md`
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts`
  - `cd frontend && npm run build`
- Parallel-safe: no

### Task T3
- Goal: README와 최소 사용자-facing 문구를 정리해 `INCOMING`의 meaning이 caller filter 기준이라는 점과 any/specific 두 모드가 있다는 점을 문서로 고정한다.
- Depends on:
  - T2
- Write Scope:
  - `README.md`
- Read Context:
  - `docs/v3/designs/2026-04-10-v3-incoming-caller-filter-mode.md`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `internal/engine/executor.go`
- Checks:
  - `rg -n "INCOMING|Caller Number|any caller" README.md frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
- Parallel-safe: no

## Notes
- 핵심은 새 기능 추가보다 숨겨진 semantics를 명시적인 계약으로 바꾸는 것이다.
- 이번 slice에서는 caller match만 다루고 called-number match는 넣지 않는다.
- root workspace에서는 docs만 갱신하고, 실제 구현은 linked worktree에서만 진행한다.
