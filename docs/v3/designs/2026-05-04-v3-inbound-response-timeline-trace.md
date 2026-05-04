---
feature: inbound-response-timeline-trace
status: plan_ready
created_at: 2026-05-04T12:18:00+09:00
---

# Inbound Response Timeline Trace

## Goal

- Incoming 이후 1001 쪽에서 Ringing/Answer를 실행하면 footer Timeline에 `180 Ringing`과 `200 OK` response가 같은 call group 안에 표시되게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md`
  - `docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md`
  - `docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md`
- Existing system facts:
  - Timeline renders SIP rows from frontend `ActionLogEvent.sipMessage`.
  - `executeRinging` emits a synthetic SIP response payload, but it only supplies direction/method/responseCode and relies on later option merging for call-id. It does not include response message type or actual INVITE from/to participants.
  - `executeAnswer` sends `200 OK` but its `Answer succeeded` action log has no `sipMessage`, so Timeline has no 200 response source.
  - Existing timeline tests prove response rows render when `sipMessage` exists.
- Bug brief:
  - Screenshot shows `1001 -> Remote` call group with only `INVITE`.
  - User expects `Incoming -> Ringing -> Answer` to show `180 Ringing` and `200 OK` in Timeline for the 1001 side.
- Reproduction:
  - Run a scenario: SIP 1001 receives Incoming, then Ringing, then Answer, then Release.
  - Open footer Timeline.
  - The selected 1001 call group shows INVITE only; no 180/200 response rows.
- Expected vs Actual:
  - Expected: Timeline shows inbound INVITE, 180 Ringing after Ringing, and 200 OK after Answer in the same call group.
  - Actual: 180/200 response actions are missing or under-specified, so Timeline does not show the full inbound response progression.
- Suspected Cause:
  - `executeAnswer` does not emit a SIP response detail for `200 OK`.
  - synthetic inbound response details do not include enough response/participant metadata from the incoming INVITE.
- Regression Risk:
  - Over-emitting duplicate response rows if future low-level SIP tracer also captures the same outbound responses.
  - Wrong call grouping if response call-id/from/to do not match the original incoming INVITE.
  - Register/call stream separation must not treat INVITE responses as REGISTER traffic.

## Plan Handoff
### Scope for Planning
- Add a backend helper that builds SIP response action-log details from a pending incoming `DialogServerSession`.
- Use that helper for Ringing 180/183 and Answer 200 response logs.
- Ensure response payload includes `messageType=response`, `method=INVITE`, responseCode/reasonPhrase, SIP Call-ID, from, and to.
- Add Go regression tests for Answer 200 and Ringing 180 payload shape.
- Add/adjust frontend timeline test only if payload shape needs explicit coverage for inbound 180/200 progression.

### Success Criteria
- `Answer succeeded` emits `sipMessage` for sent `200 OK` with the incoming INVITE Call-ID.
- `Ringing succeeded (180 Ringing)` emits a response payload with the same call group metadata.
- Timeline can render `180 Ringing` and `200 OK` for an inbound call group.
- Existing register/call timeline tests still pass.

### Non-Goals
- Do not redesign Timeline UI.
- Do not add packet-capture level SIP tracing.
- Do not change call control semantics of Ringing/Answer.
- Do not change Register timeline behavior.

### Open Questions
- None. Screenshot and code inspection are enough to scope this as missing/under-specified inbound response trace payload.

### Suggested Validation
- `go test ./internal/engine -run "TestExecuteAnswer|TestExecuteRinging" -count=1`
- `go test ./internal/engine -count=1`
- `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/components/execution-timeline.test.tsx src/features/execution/store/execution-store.test.ts`
- `npm --prefix frontend run build`
- manual: run Incoming -> Ringing -> Answer scenario and confirm Timeline shows `180 Ringing` and `200 OK` under the 1001 call group.

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
- Likely sequential dependencies:
  - backend payload contract first, frontend timeline test only if backend shape exposes missing UI coverage.
