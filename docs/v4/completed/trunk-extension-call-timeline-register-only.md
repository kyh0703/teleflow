# Trunk Extension Call Timeline Register Only

## Goal
- Fix the execution timeline so trunk -> extension scenarios surface the call SIP stream after REGISTER activity has already appeared.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v4/designs/2026-06-09-v4-trunk-extension-call-timeline-register-only.md
- apps/desktop/frontend/src/features/execution/components/execution-timeline.tsx
- apps/desktop/frontend/src/features/execution/components/execution-timeline-model.ts
- apps/desktop/frontend/src/features/execution/store/execution-store.ts
- internal/adapters/execution/eventpayload/payload.go
- internal/adapters/sip/diago/events.go

## Workspace
- Branch: fix/v4-trunk-extension-call-timeline-register-only
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Add a frontend regression test that reproduces REGISTER arriving first and call SIP messages arriving later, with the timeline selecting/showing the call group once it exists.
- Depends on:
  - none
- Write Scope:
  - apps/desktop/frontend/src/features/execution/components/execution-timeline.test.tsx
- Read Context:
  - docs/v4/designs/2026-06-09-v4-trunk-extension-call-timeline-register-only.md
  - apps/desktop/frontend/src/features/execution/components/execution-timeline.tsx
  - apps/desktop/frontend/src/features/execution/store/execution-store.ts
- Checks:
  - rtk npm test -- --run execution-timeline
- Parallel-safe: no

### Task T2
- Goal: Update timeline group selection so an auto-selected REGISTER group does not suppress a later call group, while preserving explicit user selection.
- Depends on:
  - T1
- Write Scope:
  - apps/desktop/frontend/src/features/execution/components/execution-timeline.tsx
  - apps/desktop/frontend/src/features/execution/components/execution-timeline.test.tsx
- Read Context:
  - apps/desktop/frontend/src/features/execution/components/execution-timeline-model.ts
  - apps/desktop/frontend/src/features/execution/store/execution-store.ts
- Checks:
  - rtk npm test -- --run execution-timeline
- Parallel-safe: no

### Task T3
- Goal: Verify backend SIP/action event metadata still classifies REGISTER and CALL streams correctly; patch only if the frontend regression shows missing metadata.
- Depends on:
  - T2
- Write Scope:
  - internal/adapters/execution/eventpayload/payload.go
  - internal/adapters/sip/diago/events.go
  - internal/adapters/sip/diago/*_test.go
- Read Context:
  - internal/core/execution/ports/events.go
  - apps/desktop/frontend/src/features/execution/store/execution-store.ts
- Checks:
  - rtk go test ./internal/adapters/sip/diago ./internal/adapters/execution/...
- Parallel-safe: no

### Task T4
- Goal: Run full relevant regression and record the final behavior.
- Depends on:
  - T3
- Write Scope:
  - docs/v4/plans/trunk-extension-call-timeline-register-only.md
- Read Context:
  - apps/desktop/frontend/src/features/execution/components/execution-timeline.test.tsx
  - internal/adapters/sip/diago/integration_test.go
- Checks:
  - rtk go test ./...
  - rtk npm test -- --run execution-timeline
  - manual: run the reported trunk -> extension scenario and confirm the timeline selects/displays the call SIP flow instead of staying on REGISTER
- Parallel-safe: no

## Notes
- Initial inspection points to `ExecutionTimeline` preserving an existing selected REGISTER group when `callGroups` becomes non-empty. The implementation should distinguish auto-selection from explicit sidebar selection.
- Keep REGISTER and CALL streams separated; the fix should change default selection behavior, not merge streams.
