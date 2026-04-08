---
feature: show-full-local-time-in-execution-timeline
status: plan_ready
created_at: 2026-04-08T17:20:00+09:00
---

# Show Full Local Time In Execution Timeline

## Goal

- Make execution timeline timestamps show the same full local clock time as the execution log, instead of truncating to `MM:SS.mmm` and making normal local times look incorrect.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
  - `docs/v3/designs/2026-04-08-v3-footer-sip-log-label-and-format.md`
- Existing system facts:
  - backend execution events already emit Unix milliseconds with `time.Now().UnixMilli()`.
  - execution log formatting already renders `HH:MM:SS.mmm` from the same timestamp values.
  - execution timeline formatting in `frontend/src/features/execution/components/execution-timeline.tsx` currently renders only `MM:SS.mmm`.
  - because of that formatter, a local time like `17:12:55.099` appears in timeline as `12:55.099`, which looks like a broken system clock even though the underlying timestamp is fine.
- User brief:
  - "지금 5:14분인데 Timeline은 12:55분으로 보인다. 시스템 시간이 안 맞는 것 같은데 확인해달라."

## Plan Handoff
### Scope for Planning
- Keep the backend timestamp contract unchanged.
- Update timeline time formatting so both the call list and message ladder render full local clock time consistently with the execution log.
- Add regression coverage proving timeline timestamps render hours as well as minutes, seconds, and milliseconds.

### Success Criteria
- execution timeline shows `HH:MM:SS.mmm` local time instead of `MM:SS.mmm`.
- the call list summary time and per-row ladder time use the same corrected format.
- execution log behavior stays unchanged.
- frontend regression tests cover the corrected timeline formatting.

### Non-Goals
- changing backend timestamp generation or timezone handling.
- adding UTC toggles or user-configurable time display settings.
- redesigning the timeline layout beyond the timestamp text itself.

### Open Questions
- None. The underlying bug is isolated to the frontend formatter.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: run a scenario around a non-zero hour such as 17:xx and confirm timeline shows the same hour as the execution log`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - update the formatter first, then lock the expectation in the timeline component test.
