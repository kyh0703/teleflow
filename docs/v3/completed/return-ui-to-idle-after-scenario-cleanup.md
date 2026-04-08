# Return UI To Idle After Scenario Cleanup

## Goal
- Ensure scenario cleanup fully completes after a normal run so the backend leaves the running state and the UI returns to idle.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-return-ui-to-idle-after-scenario-cleanup.md`
- `docs/v3/completed/stop-button-resets-to-idle-after-stop.md`

## Workspace
- Branch: fix/v3-return-ui-idle-after-cleanup
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: remove cleanup teardown lock contention that can keep scenario shutdown from completing, and add regression coverage for the stuck-running path.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
- Read Context:
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager.go`
  - `docs/v3/designs/2026-04-08-v3-return-ui-to-idle-after-scenario-cleanup.md`
- Checks:
  - `go test ./internal/engine -run "TestSessionStore_.*Cleanup|TestIntegration_CleanupVerification" -count=1`
  - `go test ./internal/engine -count=1`
  - `manual: execute the answered-call scenario and confirm cleanup reaches completion and the UI returns to idle`
- Parallel-safe: no

## Notes
- Keep the slice focused on cleanup completion and engine idle restoration. Do not broaden into unrelated frontend status refactors unless the backend fix proves insufficient.
