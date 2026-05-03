# Rename Start To SIP Labels

## Goal
- Builder palette의 `Instances` 섹션에서 `Start`/`Number Pool` visible copy를 `SIP DEVICE`/`SIP POOL`로 바꾸고, 기존 `sipInstance`/`startPool` payload와 scenario/runtime contract는 유지한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-29-v3-rename-start-to-sip-labels.md`
- `docs/v3/designs/2026-04-29-v3-start-palette-instance-label.md`
- `docs/v3/completed/start-palette-instance-label.md`

## Workspace
- Branch: fix/v3-rename-start-to-sip-labels
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: shared builder start-source visible titles와 focused tests를 `SIP DEVICE`/`SIP POOL` 기준으로 맞추고, drag payload와 persisted type contract는 그대로 고정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-validation.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-assignment-properties.tsx`
  - `frontend/src/features/scenario/builder/lib/instance-key.ts`
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - focused tests that assert old `Start` visible copy in touched UI paths
- Read Context:
  - `docs/v3/designs/2026-04-29-v3-rename-start-to-sip-labels.md`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/start-pool-node.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `cd frontend && npm run build`
  - manual: `/flow` palette `Instances` section shows `SIP DEVICE` and `SIP POOL`, while drag payloads remain `sipInstance` and `startPool`.
- Parallel-safe: no

## Notes
- `SIP DEVICE` remains the visible title for the legacy persisted `sipInstance` node type.
- `SIP POOL` remains the visible title for the legacy persisted `startPool` node type.
- `Start`, `Start Node`, and `SIP Instance` should remain legacy/default-label aliases where existing saved scenarios need compatibility.
