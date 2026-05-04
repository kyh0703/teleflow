---
feature: ack-after-answer-routing
status: plan_ready
created_at: 2026-05-04T15:55:34+09:00
---

# ACK After Answer Routing

## Goal

- Ensure the 1000 caller sends a routable ACK after receiving 1001's `200 OK` answer so 1001 stops retransmitting `200 OK`, Release can complete, and the caller's Disconnected wait can progress.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-05-04-v3-callee-invite-timeline-labels.md`
  - `docs/v3/designs/2026-04-06-v3-remove-local-sip-loopback-and-require-pbx-routing-for-outbound-calls.md`
  - `docs/v3/designs/2026-04-10-v3-makecall-success-on-invite-send.md`
- Existing system facts:
  - Outbound MakeCall sends INVITE, then `awaitOutboundInviteConnected` waits for answer and calls `dialog.Ack(ctx)` before emitting `Connected`.
  - The supplied run log shows 1000 receives `200 OK`, then emits `Connected event received`, but no traced ACK appears and 1001 retransmits `200 OK`.
  - The same run ends with `Release failed: context deadline exceeded` on 1001 and `Disconnected event timeout` on 1000.
  - diago/sipgo ACK construction sends 2xx ACK to the response `Contact` unless `DialogUA.RewriteContact` is enabled and there is no Record-Route.
  - Current instance creation passes `RewriteContact: false` by default.
- Bug brief:
  - User asks whether ACK did not arrive because the Timeline shows INVITE, 180 Ringing, 200 OK, then no ACK; logs show repeated 200 OK and Release timeout.
- Reproduction:
  - Run a scenario with `1000 -> 1001`, 1001 Incoming, Ringing, Answer, then Release.
  - Observe 1000 receives 200 OK and Connected event completes.
  - Observe no SIP ACK trace from 1000, repeated 200 OK responses from PBX/1001, 1001 Release timeout, and 1000 Disconnected timeout.
- Expected vs Actual:
  - Expected: after 1000 receives 200 OK, ACK is sent through a routable path, 1001 receives it, 200 OK retransmission stops, and Release/Disconnected can complete.
  - Actual: ACK is not observed by 1001/PBX; 1001 retransmits 200 OK and never reaches a confirmed dialog state for Release.
- Suspected Cause:
  - ACK follows the 200 OK `Contact` target directly. In the user's PBX/loopback setup that target can be an unroutable or non-listening address such as `10.89.0.2`, so the ACK does not reach the PBX/1001 path.
  - Because `RewriteContact` is disabled, sipgo does not fall back to the response source for no Record-Route dialogs.
- Regression Risk:
  - Enabling contact rewrite changes subsequent in-dialog request routing when peers intentionally advertise reachable Contact addresses.
  - BYE/REFER/re-INVITE routes must continue to respect Record-Route when present.
  - Register request Contact behavior must not change.

## Plan Handoff
### Scope for Planning
- Enable SIP dialog contact rewrite for managed instance transports so ACK/BYE/re-INVITE without Record-Route uses the response/request source instead of an unreachable Contact.
- Add regression coverage that created dialogs have `RewriteContact` enabled.
- Add or adjust executor coverage to prove outbound connected wait still calls ACK before emitting Connected.
- Keep Register request Contact and register authentication behavior unchanged.

### Success Criteria
- Managed instance outbound dialogs use `DialogUA.RewriteContact=true`.
- Existing outbound connected test still proves `Ack` happens before Connected event release.
- Focused engine tests pass.
- Manual run shows a SIP ACK after `200 OK`, no repeated `200 OK`, and Release/Disconnected complete.

### Non-Goals
- Do not redesign Timeline rendering.
- Do not bypass PBX routing by restoring local SIP loopback.
- Do not change SIP register Contact headers.
- Do not vendor or patch diago/sipgo.

### Open Questions
- None. Logs and code inspection are enough to scope this as in-dialog request routing.

### Suggested Validation
- `go test ./internal/engine -run 'TestCreateInstances|TestAwaitOutboundInviteConnected|TestExecuteMakeCall|TestBuildRegisterClientRequest' -count=1`
- `go test ./internal/engine -count=1`
- manual: run 1000 -> 1001 Incoming -> Ringing -> Answer -> Release and confirm ACK appears after 200 OK and no 200 OK retransmission loop occurs.

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/executor_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
- Likely sequential dependencies:
  - Instance routing fix first, then focused engine validation.
