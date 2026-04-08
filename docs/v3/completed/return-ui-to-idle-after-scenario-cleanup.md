# Return UI To Idle After Scenario Cleanup

## Goal
- Ensure scenario cleanup always completes so the engine returns to idle and unregister SIP traffic can be surfaced during teardown.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-return-ui-to-idle-after-scenario-cleanup.md`
- `internal/engine/engine.go`
- `internal/engine/instance_manager.go`

## Workspace
- Branch: fix/v3-return-ui-to-idle-after-scenario-cleanup
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Remove the cleanup deadlock risk around unregister and add backend regression coverage proving cleanup completes and the engine can leave the running state after a register-enabled scenario.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/integration_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-return-ui-to-idle-after-scenario-cleanup.md`
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Checks:
  - `go test ./internal/engine -count=1`
  - `manual: run the answered-call scenario and confirm "Cleanup completed", unregister SIP lines, and idle reset without pressing Stop`
- Parallel-safe: no

## Notes
- Frontend code stays out of scope unless backend cleanup completes and the UI still remains in a running state.
