---
feature: register-sip-trace-footer-timeline
status: plan_ready
created_at: 2026-04-20T13:50:17+09:00
---

# Register SIP Trace Footer Timeline

## Goal

- REGISTER SIP messages must be collected as SIP trace events and shown separately from call messages in the footer Timeline.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md`
  - `docs/v3/completed/separate-register-and-call-timeline-streams.md`
- Existing system facts:
  - PR #118 separated frontend register/call streams, but it depends on REGISTER SIP trace events reaching `scenario:action-log`.
  - `InstanceManager` receives SIP debug callbacks from the serving UA, but the managed REGISTER client path sends requests through `sipgo.Client.Do()` without explicitly emitting request/response trace events.
  - Current logs show `Registering DN 1000` and `Registered DN 1000`, but no `SIP sent REGISTER` or REGISTER response entries before the call starts.
- Bug brief:
  - Register messages are not being collected.
  - The footer Timeline still looks wrong because register activity is missing from the register stream.
- Reproduction:
  - Run a scenario with two register-enabled SIP instances `1000` and `1001`, then make a call from `1000` to `1001`.
  - Observe execution log: register action logs exist, but REGISTER SIP messages are absent; Timeline only has call SIP activity.
- Expected vs Actual:
  - Expected: initial REGISTER request/response, auth retry when present, qualify, and cleanup unregister traces are emitted as SIP action logs and routed to the Register Timeline section by instance.
  - Actual: initial register transaction only emits high-level action logs, so footer Timeline has no register groups and call activity dominates the view.
- Suspected Cause:
  - `managedRegisterTransaction` does not emit traced SIP messages around `client.Do()` and `client.DoDigestAuth()` calls.
  - Register response method classification is already handled by frontend stream separation, but no register messages reach that layer.
- Regression Risk:
  - Duplicate trace events are possible if both `SIPDebugTracer` and explicit register emission fire for the same transaction.
  - Auth challenge handling must show `401/407` as challenge, not failed register, when followed by successful retry.
  - Cleanup unregister trace ordering must remain after `Starting cleanup` and before `Cleanup completed`.

## Plan Handoff
### Scope for Planning
- Add an explicit register trace callback to the managed register transaction path.
- Emit REGISTER request and response traces for initial register, digest auth retry, qualify, and unregister operations.
- Add Go tests that prove initial register traces are emitted, including auth challenge/retry when applicable.
- Add or adjust frontend timeline/store tests only if missing register trace shape exposes a UI grouping bug.

### Success Criteria
- A register-enabled run emits `SIP sent REGISTER` and matching REGISTER responses for each registered instance.
- Footer Timeline receives register stream messages and can render separate register groups for `1000` and `1001`.
- Call Timeline remains call-id based and does not absorb register messages.
- Existing cleanup unregister tests still pass.

### Non-Goals
- Do not redesign the footer UI layout.
- Do not change SIP register/auth transaction semantics beyond trace emission.
- Do not alter call flow state machine behavior.

### Open Questions
- None. The supplied log is sufficient to scope this as missing backend register trace emission.

### Suggested Validation
- `rtk go test ./internal/engine/...`
- `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: run 1000/1001 register + call scenario and confirm Register Timeline has one group per instance before/alongside Calls`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - Backend trace emission first, then frontend tests only if emitted payload shape reveals a remaining grouping issue.
