---
feature: return-ui-to-idle-after-scenario-cleanup
status: plan_ready
created_at: 2026-04-08T14:05:00+09:00
---

# Return UI To Idle After Scenario Cleanup

## Goal

- Make scenario execution return to the normal idle UI state after a call flow finishes, instead of remaining stuck in a running-looking state.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/stop-button-resets-to-idle-after-stop.md`
- Existing system facts:
  - The frontend already resets execution UI on `scenario:completed` and `scenario:stopped`.
  - The reported screenshot shows `Starting cleanup` in the log but does not show `Cleanup completed`.
  - `Engine.IsRunning()` only flips back to `false` after backend cleanup finishes.
  - `SessionStore.HangupAll()` and `SessionStore.CloseAll()` currently hold the store mutex while calling dialog methods that may perform network or callback work.
- User brief:
  - "Run after finish should return to the original idle state, but it keeps showing as still running."

## Plan Handoff
### Scope for Planning
- Verify whether cleanup can block after a normal answered call finishes.
- Remove unnecessary lock hold time from cleanup-related session teardown if it can keep `IsRunning()` true.
- Add a regression test that fails if cleanup cannot complete and the engine never returns to idle.

### Success Criteria
- After a scenario finishes normally, backend cleanup reaches completion and `Engine.IsRunning()` becomes `false`.
- The frontend can naturally return to idle without relying on an extra manual stop.
- Regression tests cover the cleanup path that previously could leave execution in a running state.

### Non-Goals
- Redesigning the execution toolbar or scenario tree UX.
- Changing SIP call semantics outside the cleanup path.
- Adding new intermediate statuses such as `stopping`.

### Open Questions
- None. The evidence is sufficient to validate the cleanup path directly in code and tests.

### Suggested Validation
- `go test ./internal/engine -run "TestSessionStore_.*Cleanup|TestIntegration_CleanupVerification" -count=1`
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts`
- `manual: run the answered-call scenario from the screenshot and confirm the stop button disappears without pressing Stop`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
- Likely sequential dependencies:
  - Reproduce the cleanup lock risk in tests first, then adjust teardown, then rerun backend verification and one frontend sanity check.
