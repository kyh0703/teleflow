---
feature: instance-palette-labels-start-sip-number-pool-sip-pool
status: plan_ready
created_at: 2026-05-03T14:07:07+09:00
---

# Instance Palette Labels Start SIP Number Pool SIP Pool

## Goal

Builder palette의 `INSTANCES` 섹션에서 visible item label을 `Start`에서 `SIP`로, `Number Pool`에서 `SIP Pool`로 바꾼다. 기존 persisted/runtime node type과 drag payload contract는 유지한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-29-v3-rename-start-to-sip-labels.md`
  - `docs/v3/completed/rename-start-to-sip-labels.md`
- Existing system facts:
  - `INSTANCES` palette section currently exposes SIP-related instance sources.
  - Previous completed work targeted `SIP DEVICE`/`SIP POOL`, but the requested copy now is exactly `SIP`/`SIP Pool`.
  - Internal identifiers such as `sipInstance` and `startPool` must remain stable for saved scenarios, drag/drop, validation, and execution.
- User brief:
  - "INSTNACE에 START, Number Pool 이렇게 되있는데 이렇게 하지말고 이름을 바꾸자. Start -> SIP, Number Pool -> SIP Pool"

## Plan Handoff
### Scope for Planning
- Change the visible palette item copy under `INSTANCES` from `Start` to `SIP`.
- Change the visible palette item copy under `INSTANCES` from `Number Pool` to `SIP Pool`.
- Preserve the `INSTANCES` section label.
- Preserve internal node types, drag payloads, saved scenario schema, backend/runtime names, and migration behavior.
- Update focused frontend tests that assert palette labels or accessible item names.

### Success Criteria
- `/flow` builder palette `INSTANCES` section shows `SIP` and `SIP Pool`.
- Dragging the `SIP` item still creates or transfers the existing `sipInstance` node type.
- Dragging the `SIP Pool` item still creates or transfers the existing `startPool` node type.
- No persisted scenario JSON, backend struct/function, or migration rename is introduced.

### Non-Goals
- No rename of `sipInstance`, `startPool`, backend runtime symbols, or scenario schema.
- No palette layout redesign.
- No change to command grouping or non-instance labels.
- No change to the section heading beyond respecting the existing `INSTANCES` copy.

### Open Questions
- None. Use the exact requested visible labels: `SIP` and `SIP Pool`.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx`
- `cd frontend && npm run build`
- Manual: open `/flow` and confirm the `INSTANCES` palette section shows `SIP` and `SIP Pool`.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - shared builder label/title constants if the palette reads from centralized node metadata
- Shared files to avoid touching in parallel:
  - scenario schema/type files unless tests show visible labels are centralized there
  - backend SIP runtime files
- Likely sequential dependencies:
  - Locate the current visible label source, update copy, then update focused tests while confirming drag payloads remain unchanged.
