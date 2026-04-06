# Execution Log Readable Labels

## Goal
- execution log에서 scenario와 SIP instance 식별자를 사람이 읽는 label로 바꿔 로그 해석 비용을 줄이고, 관련 backend/frontend 계약을 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
- `docs/v1/research/v1.4-core-call-stability/performance-ready-baseline.md`

## Workspace
- Branch: feat/v3-execution-log-readable-labels
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Task ID: `T1`
- Goal: backend execution/binding log contract를 정리해 scenario name과 SIP Number 기반 label을 payload/message에 실어 raw ID 노출을 줄인다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/events.go`
  - `internal/engine/engine.go`
  - `internal/binding/engine_binding.go`
  - `internal/binding/scenario_binding.go`
  - related Go tests under `internal/engine/` or `internal/binding/`
- Read Context:
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
  - `internal/engine/graph.go`
  - `internal/scenario/repository.go`
- Checks:
  - `go test ./internal/engine ./internal/binding`
- Parallel-safe: no

### Task T2
- Task ID: `T2`
- Goal: frontend execution log/timeline이 새 label contract를 우선 사용하도록 갱신하고 fallback/tests/build를 맞춘다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - any newly added execution component tests
- Read Context:
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
  - `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts`
  - `cd frontend && npm run build`
  - `manual: /flow/:id 실행 후 log row와 timeline lane에서 사람이 읽는 label이 raw ID보다 우선 노출되는지 확인`
- Parallel-safe: no

## Notes
- 구현은 primary repo root에서 하지 않고, `exec-plan`이 준비한 linked worktree 안에서만 시작한다.
- scenario name이나 instance number를 찾지 못하는 예외 경로에서는 기존 ID fallback을 유지한다.
