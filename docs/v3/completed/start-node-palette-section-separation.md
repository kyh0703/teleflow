# Start Node Palette Section Separation

## Goal
- Builder palette에서 `Start`와 `Start Pool`을 `Commands`와 분리된 start/source 섹션으로 노출하고, 기존 `sipInstance`/`startPool` drag payload contract는 유지한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-28-v3-start-node-palette-section-separation.md`
- `docs/v3/plans/start-node-command-palette-grouping.md`
- `docs/v3/plans/sip-instance-start-node.md`
- `frontend/src/features/scenario/builder/components/node-palette.tsx`
- `frontend/src/features/scenario/builder/components/node-palette.test.tsx`

## Workspace
- Branch: feat/v3-start-node-palette-section-separation
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `Start`/`Start Pool` palette items를 `Commands`에서 분리된 start/source section으로 옮기고, payload와 command/event palette behavior를 테스트로 고정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-28-v3-start-node-palette-section-separation.md`
  - `docs/ARCHITECTURE.md`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx`
  - `cd frontend && npm run build`
  - manual: `/flow` palette에서 `Start`와 `Start Pool`이 `Commands`와 분리되어 보이고 drag 추가 payload가 유지되는지 확인
- Parallel-safe: no

## Notes
- `Start`의 persisted/runtime type은 계속 `sipInstance`다.
- `Start Pool`의 persisted/runtime type은 계속 `startPool`이다.
- 이번 bugfix는 palette grouping만 되돌리며 schema, engine, validation contract는 건드리지 않는다.
