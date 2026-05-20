# Start Node PBX Required Fields

## Goal
- Diagnose and fix the Start execution path that reports `Required fields missing` with `2 nodes have missing required fields. First: Start 1000 requires PBX setting` when the actionable Start context should be clearer or valid.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-24-v3-start-node-pbx-required-fields.md
- docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md
- docs/v3/completed/scenario-register-requires-pbx-host.md

## Workspace
- Branch: fix/v3-start-node-pbx-required-fields
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Reproduce the reported frontend validation behavior and add a focused regression test that captures the intended Start/PBX requirement.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/lib/validation.test.ts
  - frontend/src/features/scenario/builder/hooks/use-validation.test.tsx
  - frontend/src/features/scenario/builder/components/canvas.test.tsx
  - frontend/src/features/scenario/hooks/use-persist-flow-session.test.tsx
- Read Context:
  - frontend/src/features/scenario/builder/lib/validation.ts
  - frontend/src/features/scenario/builder/hooks/use-validation.ts
  - frontend/src/features/scenario/builder/components/canvas.tsx
  - frontend/src/features/scenario/hooks/use-persist-flow-session.ts
  - docs/v3/designs/2026-04-24-v3-start-node-pbx-required-fields.md
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/canvas.test.tsx
- Parallel-safe: no

### Task T2
- Goal: Adjust the smallest frontend validation/run-path contract so Start execution is not blocked by unrelated PBX-required Start nodes while preserving full-scenario PBX protection.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/lib/validation.ts
  - frontend/src/features/scenario/builder/hooks/use-validation.ts
  - frontend/src/features/scenario/hooks/use-persist-flow-session.ts
  - frontend/src/features/scenario/builder/components/canvas.tsx
- Read Context:
  - frontend/src/features/scenario/builder/types/scenario.ts
  - frontend/src/features/scenario/components/scenario-tree.tsx
  - frontend/src/features/execution/components/execution-toolbar.tsx
  - docs/v3/completed/scenario-register-requires-pbx-host.md
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx
- Parallel-safe: no

### Task T3
- Goal: Run targeted verification and document whether the final behavior is a code fix, a clarified validation requirement, or both.
- Depends on:
  - T2
- Write Scope:
  - docs/v3/plans/start-node-pbx-required-fields.md
- Read Context:
  - frontend/src/features/scenario/builder/lib/validation.ts
  - frontend/src/features/scenario/builder/hooks/use-validation.ts
  - frontend/src/features/scenario/hooks/use-persist-flow-session.ts
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx
  - cd frontend && npm run build
  - git diff --check
- Parallel-safe: no

## Notes
- Backend `PBXHost` enforcement is intentional v3 behavior and should not be relaxed.
- The first implementation decision is whether the reported run is truly a narrower Start context or the normal whole-scenario run with multiple invalid Start nodes.
- If the current UX has no separate Start-only execution mode, prefer a small validation/copy fix or Start default fix over inventing new runtime semantics.
