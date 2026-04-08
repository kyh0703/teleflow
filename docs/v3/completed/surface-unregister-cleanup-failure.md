# Surface Unregister Cleanup Failure

## Goal
- cleanup unregister가 실패해도 조용히 삼켜지지 않도록 backend action log에 instance별 failure reason을 남기고, 관련 regression tests로 그 visibility 계약을 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-surface-unregister-cleanup-failure.md`
- `docs/v3/completed/track-register-messages-in-execution-log.md`
- `internal/engine/engine.go`
- `internal/engine/instance_manager.go`
- `internal/engine/instance_manager_test.go`
- `internal/engine/integration_test.go`

## Workspace
- Branch: fix/v3-surface-unregister-cleanup-failure
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: cleanup unregister failure를 instance-aware error action log로 surface하고, unit/integration tests를 그 계약에 맞춰 보강한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/integration_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-surface-unregister-cleanup-failure.md`
  - `docs/v3/completed/track-register-messages-in-execution-log.md`
  - `internal/engine/events.go`
- Checks:
  - `go test ./internal/engine -run "TestCleanup_AllowsUnregisterTraceCallbacks|TestIntegration_RegisterCleanupCompletesAfterUnregisterTrace" -count=1`
  - `go test ./internal/engine -count=1`
  - `manual: register-enabled scenario 실행 후 cleanup unregister가 404로 실패하는 케이스에서 execution log에 unregister failure reason이 error level로 남는지 확인`
- Parallel-safe: no

## Notes
- unregister request shape나 cleanup completion semantics는 바꾸지 않고, 실패 visibility만 보강하는 slice로 유지한다.
