---
feature: scenario-load-diagnostics
status: plan_ready
created_at: 2026-05-03T21:05:28+09:00
---

# Scenario Load Diagnostics

## Goal

- Replace generic scenario load failure feedback such as `Failed to load scenario: Error` with a clearer, cause-oriented message and a way to copy diagnostics for debugging/support.
- Improve trust when a scenario cannot be opened, especially when the failure occurs before the canvas can show useful context.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-23-v3-frontend-apple-theme-refresh.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts` loads scenarios with Wails `LoadScenario(currentScenarioId)`.
  - Current catch path logs the raw error and shows `toast.error('Failed to load scenario: ' + error)`, which can collapse to `Failed to load scenario: Error`.
  - Route-level invalid IDs and binding/runtime failures can leave the canvas mostly blank with only a generic toast.
  - The app already uses `sonner` toasts and can render custom toast content if needed.
- User brief:
  - Improve the generic scenario load error from product feedback.
  - Show cause-specific messages and provide `Copy diagnostics`.

## Plan Handoff
### Scope for Planning
- Add a small frontend helper that normalizes unknown scenario-load errors into:
  - short user-facing title/message
  - best-effort cause classification such as missing scenario, parse/flow-data issue, Wails/runtime binding unavailable, permission/storage error, or unknown failure
  - diagnostics text containing scenario id, route/search name when available, error name/message/stack when available, and timestamp
- Update `use-flow-editor-controller.ts` scenario load catch path to use the helper.
- Replace the generic string toast with a richer toast containing the clearer message and a `Copy diagnostics` action.
- Keep diagnostics copy best-effort and non-blocking. If clipboard write fails, show a short fallback toast.
- Preserve existing console logging for developer debugging.
- Add focused tests for the helper and/or hook behavior without requiring a real Wails runtime.

### Success Criteria
- A failed `LoadScenario` no longer shows only `Failed to load scenario: Error`.
- The user sees an actionable cause-oriented message, for example scenario missing, scenario data unreadable, app runtime unavailable, or unexpected load failure.
- The toast exposes `Copy diagnostics`; clicking it copies useful debugging text when the Clipboard API is available.
- Existing successful scenario load behavior is unchanged.
- Tests cover generic `Error`, missing-scenario/null response, JSON parse failure, and runtime/binding-style failures where practical.

### Non-Goals
- Backend scenario persistence changes.
- Scenario recovery/repair workflow.
- New diagnostics file export.
- Global error boundary redesign.
- Analytics or telemetry.

### Open Questions
- None. Use conservative best-effort classification from local error shape and existing frontend context.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/scenario-load-error.test.ts src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx`
- `cd frontend && npm run build`
- Manual: open an invalid `/flow/:id` during frontend dev and confirm the toast message is clearer and diagnostics can be copied.

### Parallelization Hints
- Candidate write boundaries:
  - error formatting helper/tests: `frontend/src/features/scenario/builder/lib/scenario-load-error.ts`, matching test file
  - hook/toast integration: `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- Likely sequential dependencies:
  - helper contract first, tests second, hook integration third, build/test validation last.
