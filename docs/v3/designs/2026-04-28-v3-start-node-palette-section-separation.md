---
feature: start-node-palette-section-separation
status: plan_ready
created_at: 2026-04-28T00:00:00+09:00
---

# Start Node Palette Section Separation

## Goal

Builder palette에서 `Start`와 `Start Pool`을 `Commands` 섹션에서 분리해 별도 start/source 섹션으로 노출한다. 기존 내부 node type과 drag/drop payload는 유지해 scenario schema, runtime, instance assignment contract를 바꾸지 않는다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/plans/start-node-command-palette-grouping.md`
  - `docs/v3/plans/sip-instance-start-node.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx` currently renders `Start` (`type="sipInstance"`) and `Start Pool` (`type="startPool"`) inside the `Commands` section using command theme styling.
  - `Start` is user-facing copy for the legacy/internal `sipInstance` node type.
  - `Start Pool` is also a start/source node and should not visually read as a command.
  - Command/event validation and runtime assignment depend on `sipInstance` and `startPool` payloads, so those identifiers must not be renamed.
- Bug brief:
  - User reports the palette currently shows `Start` under `COMMANDS`; the earlier grouping mixed instance/source start nodes with command items.
  - Request: separate `Start`/`StartNode` from Command while keeping the Start node type as instance-compatible.
- Reproduction:
  - Open the flow builder palette.
  - Observe `Start` and `Start Pool` listed under the `Commands` accordion.
- Expected vs Actual:
  - Expected: `Start` and `Start Pool` are grouped in their own start/source section, separate from `Commands`.
  - Actual: `Start` and `Start Pool` appear as the first two items in `Commands`.
- Suspected Cause:
  - `docs/v3/plans/start-node-command-palette-grouping.md` intentionally moved `Start` into `Commands`; later UX expectation reversed that grouping decision.
- Regression Risk:
  - Accidentally renaming `sipInstance` or `startPool` payloads would break canvas creation, validation, runtime assignment, and persisted scenario compatibility.
  - Palette test updates should assert grouping without relying on brittle visual layout details.

## Plan Handoff
### Scope for Planning
- Update the builder node palette so `Start` and `Start Pool` render in a separate top section before `Commands`.
- Keep drag payloads exactly `sipInstance` and `startPool`.
- Use the existing `sipInstance` palette theme or a similarly existing start/source tone; do not introduce a schema/runtime node type rename.
- Update palette tests to prove:
  - `Start` is no longer part of the `Commands` section.
  - `Start` keeps the `sipInstance` drag payload.
  - `Start Pool` keeps the `startPool` drag payload.
  - Command contrast expectations still apply to real command items such as `MakeCall`.

### Success Criteria
- The palette has a distinct start/source section containing `Start` and `Start Pool`.
- The `Commands` section starts with actual command items and no longer contains `Start` or `Start Pool`.
- Dragging `Start` still creates the same `sipInstance` payload.
- Dragging `Start Pool` still creates the same `startPool` payload.
- Existing command and event palette behavior remains unchanged.

### Non-Goals
- No persisted scenario schema migration.
- No backend engine/runtime contract change.
- No rename of `sipInstance`, `startPool`, `START_NODE_TITLE`, or `START_POOL_TITLE`.
- No broad visual theme refresh outside the palette grouping.

### Open Questions
- None. Treat the new section label as UI copy local to the palette and keep it concise.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx`
- `cd frontend && npm run build`
- manual: open `/flow` and confirm `Start`/`Start Pool` are visually separated from `Commands`, while command drag/drop still works.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - canvas, validation, and runtime assignment files unless a test proves a regression outside palette grouping.
- Likely sequential dependencies:
  - Update test expectations first, then adjust palette section rendering.
