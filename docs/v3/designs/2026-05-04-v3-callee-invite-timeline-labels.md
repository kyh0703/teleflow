---
feature: callee-invite-timeline-labels
status: plan_ready
created_at: 2026-05-04T14:27:59+09:00
---

# Callee Invite Timeline Labels

## Goal

- For a call between 1000 and 1001, the execution Timeline should show the inbound INVITE when viewing the 1001 side and should title the call consistently as `1000 -> 1001` instead of flipping the label by local message direction.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-05-04-v3-inbound-response-timeline-trace.md`
  - `docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md`
  - `docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md`
- Existing system facts:
  - Frontend Timeline groups SIP call messages by Call-ID and renders lanes from SIP `from`, `to`, and direction metadata.
  - Current call list title logic can derive the title from the first usable lane/message, which makes inbound-side views look like `1001 -> 1000`.
  - Call stream classification keeps method-less responses attached to an existing call group by Call-ID, but the user's screenshot shows the selected answered call only has 2 messages and misses the initial inbound INVITE from the callee perspective.
  - Code inspection found `executeIncoming` emits an action log without `sipMessage`, while Ringing/Answer response logs already emit `sipMessage`.
- Bug brief:
  - User reports that from the `1001` incoming side, the incoming INVITE should be visible in Timeline but is not visible.
  - User also reports the call group label should be displayed by canonical pair, e.g. `1000 -> 1001`, instead of direction-flipped `1001 -> 1000`.
- Reproduction:
  - Build a flow where `1000` calls `1001`, `1001` waits on Incoming, then Ringing/Answer.
  - Run the scenario and open footer Timeline.
  - Select the answered call group for the 1000/1001 call.
  - Observe that the call card/list label can appear direction-flipped and the detail rows do not show the incoming INVITE expected for 1001.
- Expected vs Actual:
  - Expected: the call group title/card uses `1000 -> 1001` for the call pair and the detail view includes the inbound INVITE, followed by responses such as 180/200 when present.
  - Actual: the selected call group can show only response-side messages, and label orientation can appear as `1001 -> 1000`, which is confusing for this call pair.
- Suspected Cause:
  - Incoming INVITE is omitted from the frontend call stream because the Incoming success action log lacks a SIP request payload.
  - Once only response rows remain, Timeline grouping/title cannot show the expected inbound INVITE row for the callee side.
- Regression Risk:
  - Incorrectly canonicalizing non-numeric SIP URIs or transfer dialogs could make titles less useful.
  - Register timeline stream must remain separate from call timeline stream.
  - Timeline row ordering must preserve SIP event order and avoid duplicate INVITE rows.

## Plan Handoff
### Scope for Planning
- Add a backend SIP request payload helper for accepted Incoming dialogs.
- Emit the inbound INVITE `sipMessage` on the Incoming success action log, preserving the real SIP Call-ID, from, and to fields.
- Add/extend backend regression coverage so Incoming success logs include `messageType=request`, `method=INVITE`, SIP Call-ID, from, and to.
- Re-run focused frontend Timeline/store tests to ensure the added backend payload is compatible with existing call grouping.

### Success Criteria
- A 1000-to-1001 answered call group appears as `1000 -> 1001`.
- The selected Timeline detail includes the inbound `INVITE` row for the 1001 side.
- Existing register/call separation behavior remains unchanged.
- Existing Timeline and execution-store tests pass.

### Non-Goals
- Do not redesign the Timeline UI.
- Do not change SIP execution semantics.
- Do not change backend response emission beyond what is strictly needed to keep the INVITE in the call group.
- Do not change register timeline titles.

### Open Questions
- None. Screenshot and current Timeline/store boundaries are enough to scope the fix.

### Suggested Validation
- `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/components/execution-timeline.test.tsx src/features/execution/store/execution-store.test.ts`
- `npm --prefix frontend run build`
- manual: run `1000 -> 1001` Incoming -> Ringing -> Answer flow and confirm the selected Timeline call group shows `1000 -> 1001` and contains the inbound `INVITE`.

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/store/execution-store.ts`
- Likely sequential dependencies:
  - Backend Incoming payload first, then focused backend/frontend validation.
