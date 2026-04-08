---
feature: return-ui-to-idle-after-scenario-cleanup
status: plan_ready
created_at: 2026-04-08T14:05:00+09:00
---

# Return UI To Idle After Scenario Cleanup

## Goal

- Make scenario execution return to the normal idle UI state after a call flow finishes, instead of remaining stuck in a running-looking state because backend cleanup never completes.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/stop-button-resets-to-idle-after-stop.md`
- Existing system facts:
  - The frontend already resets execution UI on `scenario:completed` and `scenario:stopped`.
  - The reported logs show `Starting cleanup` but do not reach `Cleanup completed`.
  - `Engine.IsRunning()` only flips back to `false` after backend cleanup finishes.
  - `InstanceManager.Cleanup()` currently holds `im.mu` while calling `registerTx.Unregister()`.
  - SIP trace callbacks used during unregister resolve the target instance through `InstanceManager.resolveTraceTarget()`, which also acquires `im.mu`.
  - `REGISTER` and `UNREGISTER` SIP messages are already eligible for trace capture, so missing unregister lines during cleanup are more likely a symptom of cleanup hanging than a separate filtering gap.
- User brief:
  - "Scenario execution already ended, but it keeps showing as still running. It looks like instance cleanup is not happening, and unregister messages are not traceable."

## Plan Handoff
### Scope for Planning
- Verify the cleanup path that runs after a normal answered call and a register-enabled scenario.
- Remove cleanup lock hold time around unregister or other teardown work that can re-enter SIP trace callbacks.
- Add regression coverage that proves cleanup finishes, unregister trace can flow, and the engine leaves the running state without frontend-specific workarounds.

### Success Criteria
- After a scenario finishes normally, backend cleanup reaches completion and `Engine.IsRunning()` becomes `false`.
- A register-enabled cleanup path can emit unregister SIP trace events instead of stalling before they are surfaced.
- The frontend can naturally return to idle without relying on an extra manual stop because the backend now emits normal completion.
- Regression tests cover the cleanup path that previously could leave execution in a running state.

### Non-Goals
- Redesigning the execution toolbar or scenario tree UX.
- Changing SIP registration or call semantics outside the cleanup path.
- Adding new intermediate statuses such as `stopping`.
- Building a separate protocol inspector just for register messages.

### Open Questions
- None. The evidence is sufficient to validate the cleanup path directly in code and tests.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `manual: run the answered-call scenario from the log and confirm cleanup reaches completion, unregister SIP lines appear, and the stop button disappears without pressing Stop`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/integration_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `internal/engine/integration_test.go`
- Likely sequential dependencies:
  - Reproduce the cleanup lock risk in tests first, then adjust teardown, then rerun backend verification and one manual scenario sanity check.
