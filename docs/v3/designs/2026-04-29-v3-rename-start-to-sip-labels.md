---
feature: rename-start-to-sip-labels
status: plan_ready
created_at: 2026-04-29T00:00:00+09:00
---

# Rename Start To SIP Labels

## Goal

Builder palette의 `Instances` 섹션 안에서 single SIP source item을 `Start`가 아니라 `SIP DEVICE`로, range-backed item을 `Number Pool`이 아니라 `SIP POOL`로 표시한다. 기존 `sipInstance`/`startPool` scenario schema와 runtime contract는 유지한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-29-v3-start-palette-instance-label.md`
  - `docs/v3/completed/start-palette-instance-label.md`
- Existing system facts:
  - Current completed copy shows the palette section as `Instances`, with child items `Start` and `Number Pool`.
  - `Start` is user-facing copy for the persisted/runtime `sipInstance` node type.
  - `Number Pool` is user-facing copy for the persisted/runtime `startPool` node type.
  - The screenshot shows the visible issue in the `INSTANCES` section only.
- Bug brief:
  - User says `Start` should not be the visible name in this palette context.
  - User wants `Start` changed to `SIP DEVICE`, and `Number Pool` changed to `SIP POOL`.
- Reproduction:
  - Open `/flow`.
  - Inspect the left builder palette `INSTANCES` section.
  - Observe the two cards labeled `Start` and `Number Pool`.
- Expected vs Actual:
  - Expected: the cards read `SIP DEVICE` and `SIP POOL`.
  - Actual: the cards read `Start` and `Number Pool`.
- Suspected Cause:
  - The previous copy pass optimized away awkward `Start Pool` wording but kept non-domain labels.
  - The palette item title constants and tests still reflect `Start`/`Number Pool`.
- Regression Risk:
  - Accidentally renaming internal `sipInstance` or `startPool` values would break drag/drop, persisted scenarios, validation, and execution.
  - Copy references in node headers, properties, and validation may share constants with the palette; decide intentionally whether the shared visible title should also change or whether only palette item copy should change.

## Plan Handoff
### Scope for Planning
- Change the `Instances` palette item labels from `Start` to `SIP DEVICE` and from `Number Pool` to `SIP POOL`.
- Preserve the `Instances` section heading.
- Preserve internal node types, drag payloads, persisted schema, and backend runtime names.
- Update focused frontend tests that assert palette labels and drag payload contracts.
- If the title constants are shared by node headers/properties/validation, update only the user-visible copy needed to keep the UI internally consistent, without touching schema identifiers.

### Success Criteria
- `/flow` palette `Instances` section shows two cards labeled `SIP DEVICE` and `SIP POOL`.
- Dragging `SIP DEVICE` still creates or transfers a `sipInstance` node.
- Dragging `SIP POOL` still creates or transfers a `startPool` node.
- `Commands` grouping remains unchanged.
- No backend type, persisted JSON field, or scenario migration changes are introduced.

### Non-Goals
- No rename of `sipInstance`, `startPool`, backend `StartNodes`, or engine structs/functions.
- No palette layout redesign.
- No change to the `Instances` section label.
- No scenario migration.

### Open Questions
- None for this bug. Use the exact requested visible labels: `SIP DEVICE` and `SIP POOL`.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/lib/validation.test.ts`
- `cd frontend && npm run build`
- manual: open `/flow` and confirm the `Instances` section shows `SIP DEVICE` and `SIP POOL`.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - shared title/copy constants under `frontend/src/features/scenario/builder/types/` if used by palette labels
  - focused tests that assert old `Start` or `Number Pool` copy
- Shared files to avoid touching in parallel:
  - any files already modified by active palette/start-node work in the primary root
  - shared scenario type files if another task is changing validation or serialization
- Likely sequential dependencies:
  - Locate the current label source, decide whether it is palette-only or shared visible title, then update tests around that exact contract.
