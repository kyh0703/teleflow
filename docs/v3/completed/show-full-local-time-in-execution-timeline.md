# Show Full Local Time In Execution Timeline

## Goal
- Make execution timeline timestamps display the full local clock time so they match the execution log and stop looking like a broken system clock.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-show-full-local-time-in-execution-timeline.md`
- `frontend/src/features/execution/components/execution-timeline.tsx`

## Workspace
- Branch: fix/v3-show-full-local-time-in-execution-timeline
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Update execution timeline timestamp formatting to show local hours and add a regression test that proves the timeline renders full clock time.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-show-full-local-time-in-execution-timeline.md`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
  - `manual: run a scenario around a non-zero hour such as 17:xx and confirm timeline shows the same hour as the execution log`
- Parallel-safe: no

## Notes
- Keep the fix strictly inside the timeline formatter unless testing shows a deeper timestamp contract issue.
