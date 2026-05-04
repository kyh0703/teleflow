---
feature: execution-flow-clarity
status: plan_ready
created_at: 2026-05-04T13:26:55+09:00
---

# Execution Flow Clarity

## Goal

Remove redundant validation-success copy and make the scenario execution flow easier to scan while preserving existing run validation, logging, and timeline behavior.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/completed/auto-open-execution-footer-on-run.md`
  - `docs/v3/completed/continuous-edge-flow-animation-during-execution.md`
  - `docs/v3/completed/scenario-grouped-execution-timeline.md`
- Existing system facts:
  - `/flow` execution already has visual state through node status, edge animation, execution log, and timeline.
  - Footer console supports `Log` and `Timeline` tabs via `frontend/src/layouts/flow-console-panel.tsx`.
  - Scenario run entrypoints already open the execution log before running.
- Bug brief:
  - Screenshot shows a green validation success card with `검증 통과` and `시나리오를 실행할 수 있습니다`.
  - This success copy is not useful enough to keep on the primary flow surface.
  - User says execution flow is hard to see.
- Reproduction:
  - Open scenario builder.
  - Reach a valid scenario state.
  - Observe persistent validation success copy before or around run.
  - Start or inspect execution and note that the flow progression is not visually clear enough.
- Expected vs Actual:
  - Expected: valid state should not show a redundant success message, and active execution should expose the current flow more directly.
  - Actual: valid state consumes attention with success copy, while the execution flow signal is too subtle.
- Suspected Cause:
  - Validation UI treats success as a prominent message instead of only surfacing blocking errors.
  - Execution state is split across canvas, log, and timeline without enough default emphasis on the flow-oriented view.
- Regression Risk:
  - Removing success copy must not hide validation errors.
  - Changing default console behavior must not break log visibility needed for troubleshooting.
  - Visual emphasis must not obscure node labels, controls, or existing edge animation.

## Plan Handoff
### Scope for Planning
- Locate the validation-success message source and remove or demote the valid-state success card.
- Keep validation failure messaging intact.
- Improve the execution flow view by prioritizing the timeline or canvas flow state at run time, using existing execution store and console tab patterns.
- Add focused tests for success-copy absence and execution-flow visibility/default tab behavior.

### Success Criteria
- The green `검증 통과 / 시나리오를 실행할 수 있습니다` copy no longer appears for a valid scenario.
- Invalid scenarios still show actionable validation errors and still block run.
- Starting a scenario makes the execution flow easier to see without an extra manual step.
- Existing execution log, timeline grouping, and edge animation tests remain green.

### Non-Goals
- No backend execution engine changes.
- No redesign of the whole `/flow` layout.
- No changes to scenario validation rules.
- No new graph execution model.

### Open Questions
- None blocking. If implementation finds both log and timeline are required at run start, prefer preserving log access while making the flow view visually primary.

### Suggested Validation
- `cd frontend && npx vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/layouts/flow-console-panel.test.tsx src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- Manual: valid scenario shows no success card.
- Manual: invalid scenario still shows validation errors.
- Manual: run starts with an immediately visible flow-oriented execution view.

### Parallelization Hints
- Candidate write boundaries:
  - Validation copy/UI surface: scenario builder canvas or validation hook/components.
  - Execution visibility: workspace panel store, flow console panel, execution timeline/canvas entrypoints.
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/layouts/flow-console-panel.tsx`
- Likely sequential dependencies:
  - Decide target run-start console tab or visual emphasis before updating entrypoint tests.
