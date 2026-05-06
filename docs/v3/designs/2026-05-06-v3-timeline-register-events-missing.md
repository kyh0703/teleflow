---
feature: timeline-register-events-missing
status: plan_ready
created_at: 2026-05-06T14:22:41+09:00
---

# Timeline Register Events Missing

## Goal

- Runtime log에 보이는 REGISTER request/response가 footer Timeline의 Register section에서도 DN별로 빠짐없이 보이게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md`
  - `docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md`
  - `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
- Existing system facts:
  - `frontend/src/features/execution/store/execution-store.ts` keeps `sipMessages`, `registerMessages`, and `callMessages` separately.
  - `isRegisterTimelineMessage()` classifies messages with `sipMessage.method === REGISTER` as register timeline messages; method-less responses are classified by an existing register `Call-ID`.
  - `frontend/src/features/execution/components/execution-timeline.tsx` renders Register cards from `registerMessages`, grouped by `instanceId`.
  - `buildRegisterGroups()` already supports multiple instance groups when `registerMessages` contains both DN 1000 and DN 1001 messages.
  - Existing tests cover pre-start register preservation and two-instance register grouping, but not the observed run where Timeline only shows one DN and one response message.
- Bug brief:
  - User ran a scenario with DN 1000 and DN 1001 both registering.
  - Runtime log shows:
    - `SIP [1000] [Send] REGISTER`
    - `SIP [1000] [Recv] 200 OK`
    - `SIP [1001] [Send] REGISTER`
    - `SIP [1001] [Recv] 200 OK`
    - cleanup unregister REGISTER traffic for both DNs.
  - Screenshot Timeline Register section shows only `1001 Register` with `1 msgs`, and detail shows only one `200 OK` arrow.
- Reproduction:
  - Configure two register-enabled SIP instances, DN 1000 and DN 1001.
  - Run a call scenario where DN 1000 calls DN 1001.
  - Open footer Timeline and inspect Register section.
  - Compare with execution/runtime log that contains both DN REGISTER send/recv pairs.
- Expected vs Actual:
  - Expected: Register section shows DN 1000 and DN 1001 register groups, each with matching REGISTER request and response rows; cleanup unregister traces should either appear in the same DN register group in order or be intentionally filtered by an explicit rule.
  - Actual: Register section shows only one DN group and only one response message, despite log evidence that more register traces were emitted.
- Suspected Cause:
  - Register SIP traces are visible in logs but not all of them reach `registerMessages`, or they reach it with unstable/missing `instanceId`, `method`, or `Call-ID` data that breaks frontend classification/grouping.
  - The current test matrix validates ideal register payloads, not the real mixed startup/register/call/cleanup event sequence from the supplied log.
  - A reset/order edge between `scenario:started`, pre-start register traces, and later register traces may still drop part of the register stream in real runs.
- Regression Risk:
  - Fixing register retention can accidentally duplicate call SIP messages or route INVITE responses into Register.
  - Cleanup unregister traffic can crowd the Register card if ordering/grouping is not deliberate.
  - Timeline selection/default group behavior can shift when multiple register groups appear before call groups.

## Plan Handoff
### Scope for Planning
- Reproduce the supplied event sequence in focused frontend store/timeline tests using both DN 1000 and DN 1001 register traces plus call traces.
- Verify whether missing Timeline entries are caused by store classification, event reset timing, component grouping, or backend payload shape.
- Fix the smallest layer that drops or misclassifies register traces.
- Preserve current Register/Calls section separation and existing call-id-based call timeline behavior.
- If backend payload shape is incomplete for real register traces, add a backend regression test and normalize emitted register trace fields.

### Success Criteria
- Timeline Register section shows separate visible groups for DN 1000 and DN 1001 in the supplied scenario shape.
- Each initial register group includes both REGISTER request and 200 OK response.
- Method-less REGISTER responses remain paired by Call-ID.
- Call Timeline continues to show INVITE/180/200/ACK/BYE as call flow, not register flow.
- Cleanup unregister traces are either shown in order under the corresponding DN register group or excluded by a documented and tested rule.

### Non-Goals
- Do not redesign the Timeline layout.
- Do not change SIP registration/auth transaction semantics.
- Do not change PBX settings or scenario builder node contracts.
- Do not add a raw protocol inspector beyond existing raw SIP row detail.

### Open Questions
- Should cleanup unregister REGISTER traffic be visible by default in the Register group, or should the Register card focus only on startup registration? Default assumption: show it if it is already emitted as SIP trace, but keep ordering readable.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `rtk go test ./internal/engine/...`
- `manual: DN 1000/1001 register + call scenario 실행 후 Timeline Register section에 1000/1001이 모두 보이고 각 카드에 REGISTER + 200 OK가 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
  - backend payload issue가 확인될 때만 `internal/engine/events.go`, `internal/engine/instance_manager.go`, `internal/engine/register_test.go`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - supplied event sequence를 store test로 먼저 재현한다.
  - store 분류/retention 원인을 고친 뒤 component grouping과 visual regression test를 맞춘다.
  - backend payload shape가 원인이면 backend trace normalization을 먼저 고정한 뒤 frontend를 단순화한다.
