# Register SIP Trace Footer Timeline

## Goal
- Ensure REGISTER SIP messages are emitted as trace logs and visible in the footer Timeline register section.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md`
- `docs/v3/completed/separate-register-and-call-timeline-streams.md`

## Workspace
- Branch: fix/v3-register-sip-trace-footer-timeline
- Base: main
- Isolation: git worktree required
- Created by: manual fix-bug fallback

## Task Graph
### Task T1
- Goal: managed REGISTER transactions emit traced SIP request/response events for initial register, auth retry, qualify, and unregister.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Checks:
  - `rtk go test ./internal/engine/...`
- Parallel-safe: no

### Task T2
- Goal: verify frontend store/timeline still separates emitted REGISTER traces from call traces.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- `planning`/`exec-plan` automation is unavailable in this environment, so this is the scoped manual handoff for the supplied bug.
- Root implementation is not allowed; code changes are made in the linked worktree for `fix/v3-register-sip-trace-footer-timeline`.
