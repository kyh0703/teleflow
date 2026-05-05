---
feature: timeline-raw-sip-message-detail
status: plan_ready
created_at: 2026-05-05T00:08:57+09:00
---

# Timeline Raw SIP Message Detail

## Goal

- Timeline의 SIP 메시지 항목을 클릭하면 해당 이벤트의 raw SIP 전문을 볼 수 있게 만들어 통화/REGISTER 디버깅을 빠르게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
  - `docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md`
  - User-supplied visual reference: `https://developers-apps-in-toss.toss.im/design/miniapp-branding-guide.html`
- Existing system facts:
  - Backend emits Timeline SIP activity through `scenario:action-log` with `sipMessage` metadata from `WithSIPTraceMessage`.
  - `InstanceManager.handleSIPTrace` receives raw `[]byte`, parses it with `sip.ParseMessage`, then emits only parsed method/status/call-id/from/to metadata.
  - Frontend keeps `ActionLog.sipMessage` in `frontend/src/features/execution/store/execution-store.ts` and renders Timeline groups in `execution-timeline.tsx`.
  - Current `SIPMessageDetail` type has no raw payload or stable trace identifier, so the UI cannot show the original SIP headers/body after clicking a Timeline message.
- User brief:
  - Timeline에 SIP 메시지가 보이지만 클릭해도 원문 전문을 볼 수 없다.
  - 백엔드에서 해당 SIP 원문 메시지를 찾아 보여주면 디버깅이 덜 불편하다.

## Plan Handoff
### Scope for Planning
- Preserve raw SIP text when backend trace bytes are parsed, and attach it to a stable per-message detail contract.
- Add a lightweight frontend inspection flow from Timeline rows/messages to a raw SIP detail panel or modal.
- Make the clickable target obvious without turning the Timeline into a dense protocol table.
- Keep raw message display read-only, monospace, selectable, and line-break preserving.
- Cover both request and response traces, including REGISTER and call messages.

### Success Criteria
- Clicking a Timeline SIP request or response opens the exact raw SIP message for that event.
- Raw detail includes start line, headers, and body if present, with original line breaks preserved.
- Existing Timeline grouping/order for register and call streams remains unchanged.
- If a legacy SIP event lacks raw text, the UI shows a small unavailable state instead of crashing.
- Backend and frontend tests verify raw payload propagation and click-to-detail rendering.

### Non-Goals
- Do not build a full SIP packet search/index UI.
- Do not persist raw SIP traces beyond the current execution log retention behavior.
- Do not add new dependencies.
- Do not redesign the overall Timeline layout or execution footer navigation.
- Do not expose credentials beyond what already exists in the raw SIP trace; masking can be a follow-up if needed.

### Open Questions
- None for initial implementation. Use inline `sipMessage.raw` unless planning finds an existing inspection store pattern that strongly favors a backend lookup by trace id.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: run a REGISTER + call scenario, click REGISTER/INVITE/response Timeline rows, confirm raw SIP text opens and preserves headers/body`

### Parallelization Hints
- Candidate write boundaries:
  - Backend payload: `internal/engine/events.go`, `internal/engine/engine.go`, `internal/engine/instance_manager.go`, backend tests
  - Frontend type/store: `frontend/src/features/execution/types/execution.ts`, `frontend/src/features/execution/store/execution-store.ts`, store tests
  - Frontend Timeline UI: `frontend/src/features/execution/components/execution-timeline.tsx`, Timeline tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/types/execution.ts`
- Likely sequential dependencies:
  - Backend raw payload contract first, then frontend type/store adaptation, then Timeline inspection UI.
