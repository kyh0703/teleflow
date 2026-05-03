---
feature: start-palette-instance-label
status: plan_ready
created_at: 2026-04-29T10:13:26+09:00
---

# Start Palette Instance Label

## Goal

Builder palette의 start/source 섹션명을 `Start Nodes`에서 `Instances`로 바꾸고, `Start Pool` 사용자 가시 명칭은 중복된 start 어감을 피하는 이름으로 정리한다. 기존 `sipInstance`/`startPool` drag payload와 runtime contract는 유지한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-28-v3-start-node-palette-section-separation.md`
  - `docs/v3/completed/start-node-palette-section-separation.md`
  - `docs/v3/designs/2026-04-13-v3-start-node-label-start.md`
- Existing system facts:
  - `Start` is the user-facing label for the persisted/runtime `sipInstance` node type.
  - `Start Pool` is the user-facing label for the persisted/runtime `startPool` node type.
  - Current in-progress palette work separates `Start` and `Start Pool` from `Commands` into a `Start Nodes` section.
  - The palette section header is visual copy only; it must not rename node payloads.
- Bug brief:
  - User reports the palette now puts start/source items inside a `START NODES` section, but this reads wrong for the mental model.
  - User suggests `INSTANCE`/instance wording instead.
  - User also reports `Start Start Pool` has an awkward repeated start sound and asks for a better name.
- Reproduction:
  - Open the flow builder palette after the start/source separation change.
  - Observe the section label `START NODES`.
  - Read `Start` and `Start Pool` as children of that section.
- Expected vs Actual:
  - Expected: the section reads as an instance/source category, preferably `Instances`, and the range-backed item avoids duplicated start wording.
  - Actual: the section reads `START NODES`, and `Start Pool` under a start section creates a `Start Start Pool` mental model.
- Suspected Cause:
  - The previous palette separation used the implementation-oriented term `Start Nodes` as the new section heading.
  - `Start Pool` kept the original start-prefixed label even though it now appears under a start/source section.
- Regression Risk:
  - Accidentally renaming `sipInstance` or `startPool` payloads would break drag/drop, persisted scenarios, validation, and execution.
  - Renaming `Start` itself may conflict with completed `start-node-label-start` scope; keep single-number start item as `Start` unless explicitly changed.

## Plan Handoff
### Scope for Planning
- Change the palette section title from `Start Nodes` to `Instances`.
- Rename user-facing `Start Pool` copy to a less awkward label while preserving the `startPool` internal type.
- Preferred naming:
  - Section: `Instances`
  - Single item: `Start`
  - Pool item: `Number Pool`
- Acceptable domain-specific alternative if the product wants telephony terminology:
  - Pool item: `DN Pool`
- Update palette tests to assert the `Instances` section contains `Start` and the renamed pool item, while `Commands` does not.
- Update focused copy/test expectations that depend on `START_POOL_TITLE` if the title constant is changed.

### Success Criteria
- `/flow` palette shows an `Instances` section, not `Start Nodes`.
- The range-backed start/source node no longer appears as `Start Pool` in user-visible palette/node title copy; preferred label is `Number Pool`.
- Dragging `Start` still uses `sipInstance`.
- Dragging the pool item still uses `startPool`.
- `Commands` remains limited to command nodes.
- Existing scenario schema and backend execution behavior are unchanged.

### Non-Goals
- No persisted scenario migration.
- No backend field/type rename.
- No rename of internal `sipInstance`, `startPool`, or backend `StartNodes`.
- No broad palette visual redesign outside naming.

### Open Questions
- If this product intentionally exposes DN terminology to end users, use `DN Pool`; otherwise use `Number Pool`.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- `cd frontend && npm run build`
- manual: open `/flow` and confirm the palette reads `Instances`, with `Start` and `Number Pool` grouped above `Commands`.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - node/title tests that reference `START_POOL_TITLE`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - any root worktree changes already in progress for palette separation.
- Likely sequential dependencies:
  - Decide `Number Pool` vs `DN Pool`, then update shared title constant and palette tests.
