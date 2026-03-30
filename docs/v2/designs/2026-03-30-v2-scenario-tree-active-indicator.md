---
feature: scenario-tree-active-indicator
status: plan_ready
created_at: 2026-03-30T17:51:49.9431105+09:00
---

# Scenario Tree Active Indicator

## Goal
- Separate the current-scenario cue from the save-status dot in the scenario tree.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-29-v2-scenario-save-state-visibility.md`
- Existing system facts:
  - `ScenarioTree` currently renders a small active dot and a save-status dot in the same row.
  - The save-status dot already communicates `saved`, `modified`, and `saving`.
  - The active row already uses `bg-accent`.
- User brief:
  - The black selection dot is too close to the save-status indicator and is hard to parse.
  - The selection cue should use a different shape so it is not mistaken for save state.

## Plan Handoff
### Scope for Planning
- Replace the active dot in `ScenarioTree` with a chevron marker.
- Keep the save-status dot colors, meaning, and tooltip unchanged.
- Add a minimal semantic hook so tests can identify the current row.
- Update the related `ScenarioTree` test.

### Success Criteria
- The active scenario row no longer shows the black dot.
- The active scenario uses a chevron marker that is visually distinct from the save-status dot.
- Save-status dots still communicate row state exactly as before.
- Related tests pass against the new current-row marker.

### Non-Goals
- Changing the save-status color system
- Redesigning tree row actions or layout
- Changing scenario selection or navigation behavior

### Open Questions
- None. This is a visual cue swap only.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
- `cd frontend && npm run build`
