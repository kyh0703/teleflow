# Track Register Messages In Execution Log

## Goal
- register-enabled SIP instance의 execution log/timeline에서 `REGISTER` lifecycle이 보이도록 만들고, cleanup/register loop 실패를 조용히 삼키지 않고 진단 가능한 이벤트로 남긴다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
- `docs/v1/completed/2026-03-23-backend-log-bridge.md`
- `docs/v2/completed/sip-instance-unregister-digest-auth.md`
- `internal/engine/events.go`
- `internal/engine/engine.go`
- `internal/engine/instance_manager.go`
- `internal/engine/register_test.go`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/execution/components/execution-log.tsx`
- `frontend/src/features/execution/components/execution-timeline.tsx`

## Workspace
- Branch: feat/v3-track-register-messages-in-execution-log
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend register path에서 `REGISTER`/`UNREGISTER` trace와 lifecycle action log를 emit해 initial register, qualify loop, cleanup unregister 실패까지 structured visibility를 만든다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/events.go`
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
  - `docs/v2/completed/sip-instance-unregister-digest-auth.md`
  - `internal/logbridge/logbridge.go`
- Checks:
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: frontend execution log/timeline이 register traces를 읽기 쉽게 보여주도록 상태 문구와 rendering을 최소 보정하고 관련 tests를 고정한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-log.test.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
  - `frontend/src/features/execution/store/execution-store.test.ts`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
  - `frontend/src/features/execution/store/execution-store.ts`
  - backend payload changes from T1
- Checks:
  - `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-log.test.tsx src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
  - `manual: register-enabled scenario 실행/중지 시 register lifecycle이 execution surfaces에 남는지 확인`
- Parallel-safe: no

## Notes
- `docs/`는 primary repo root가 source of truth다.
- 실제 코드 수정은 linked worktree가 준비된 뒤 그 경로 안에서만 진행한다.
