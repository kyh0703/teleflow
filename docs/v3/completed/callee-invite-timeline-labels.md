# Callee Invite Timeline Labels

## Goal

- Fix Incoming execution tracing so a 1000-to-1001 answered call keeps the inbound INVITE visible for the 1001 side and displays the call group title as `1000 -> 1001`.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-05-04-v3-callee-invite-timeline-labels.md`
- `docs/v3/designs/2026-05-04-v3-inbound-response-timeline-trace.md`
- `internal/engine/executor.go`
- `internal/engine/executor_test.go`
- `frontend/src/features/execution/components/execution-timeline.tsx`
- `frontend/src/features/execution/components/execution-timeline.test.tsx`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/execution/store/execution-store.test.ts`

## Workspace

- Branch: fix/v3-callee-invite-timeline-labels
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph

### Task T1
- Goal: Add focused Incoming regression coverage and emit inbound INVITE SIP payloads so Timeline grouping receives the missing request row with canonical caller/callee fields.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
- Read Context:
  - `docs/v3/designs/2026-05-04-v3-callee-invite-timeline-labels.md`
  - `docs/v3/designs/2026-05-04-v3-inbound-response-timeline-trace.md`
  - `docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md`
- Checks:
  - `go test ./internal/engine -run 'TestExecuteIncoming|TestExecuteAnswer|TestExecuteRinging|TestWithInbound|TestWithSIPTraceMessage' -count=1`
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/components/execution-timeline.test.tsx src/features/execution/store/execution-store.test.ts`
  - `npm --prefix frontend run build`
  - manual: run 1000 -> 1001 Incoming -> Ringing -> Answer flow and confirm Timeline title and INVITE row.
- Parallel-safe: no

## Notes

- Single sequential task. The fix touches shared executor code and the regression test that guards its event contract.
