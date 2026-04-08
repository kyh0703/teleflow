# Timeline Preserve SIP Order

## Goal
- execution timeline이 동일한 millisecond timestamp 충돌에서도 실제 SIP 관측 순서를 유지해서 `ACK`가 `BYE`보다 먼저 보이도록 만들고, 회귀 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md`
- `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
- `docs/v3/designs/2026-04-07-v3-timeline-pbx-hop-and-clear-sip-statuses.md`
- `internal/engine/engine.go`
- `internal/engine/events.go`
- `frontend/src/features/execution/types/execution.ts`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/execution/components/execution-timeline.tsx`

## Workspace
- Branch: fix/v3-timeline-preserve-sip-order
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend action-log emission에 monotonic `sequence`를 추가해서 traced SIP events가 동일 ms 충돌에서도 deterministic order를 가지게 만든다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/engine.go`
  - `internal/engine/events.go`
  - `internal/engine/*_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md`
  - `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
  - `internal/engine/instance_manager.go`
- Checks:
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: frontend store/timeline이 `sequence`를 보존하고 같은 timestamp에서는 semantic 추측 정렬 대신 관측 순서를 사용하도록 바꾸고, `ACK -> BYE` 회귀 테스트를 추가한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- design/plan 문서는 primary repo root `docs/`가 source of truth다.
- 실제 코드 수정은 linked worktree가 준비된 뒤 그 경로 안에서만 진행한다.
