# Instance Palette Labels Start SIP Number Pool SIP Pool

## Goal
- `/flow` builder palette의 `Instances` section item labels를 `SIP`와 `SIP Pool`로 바꾸고, existing `sipInstance`/`startPool` drag payload and scenario/runtime contracts remain unchanged.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-03-v3-instance-palette-labels-start-sip-number-pool-sip-pool.md
- docs/v3/designs/2026-04-29-v3-rename-start-to-sip-labels.md
- docs/v3/completed/rename-start-to-sip-labels.md

## Workspace
- Branch: fix/v3-instance-palette-labels-sip-pool
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Palette-only instance item copy shows `SIP` and `SIP Pool` while preserving `sipInstance` and `startPool` drag payloads.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/components/node-palette.tsx
  - frontend/src/features/scenario/builder/components/node-palette.test.tsx
- Read Context:
  - docs/v3/designs/2026-05-03-v3-instance-palette-labels-start-sip-number-pool-sip-pool.md
  - frontend/src/features/scenario/builder/types/scenario.ts
  - frontend/src/features/scenario/builder/components/canvas.tsx
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx
  - cd frontend && npm run build
  - manual: `/flow` builder palette `Instances` section shows `SIP` and `SIP Pool`; drag payloads remain `sipInstance` and `startPool`.
- Parallel-safe: no

## Notes
- Keep `START_NODE_TITLE` and `START_POOL_TITLE` unchanged unless implementation proves the palette cannot be decoupled from shared node/default label copy.
- Do not rename `sipInstance`, `startPool`, saved scenario fields, backend runtime symbols, or validation contracts.
