# Start Palette Instance Label

## Goal
- Builder palette의 start/source 섹션을 `Instances`로 표시하고, range-backed start/source node의 사용자 가시 명칭을 `Number Pool`로 정리해 `Start Start Pool`처럼 읽히는 UI copy를 제거한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-29-v3-start-palette-instance-label.md`
- `docs/v3/designs/2026-04-28-v3-start-node-palette-section-separation.md`
- `docs/v3/completed/start-node-palette-section-separation.md`
- `docs/v3/designs/2026-04-13-v3-start-node-label-start.md`
- `frontend/src/features/scenario/builder/components/node-palette.tsx`
- `frontend/src/features/scenario/builder/types/scenario.ts`

## Workspace
- Branch: fix/v3-start-palette-instance-label
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: palette section title and pool copy를 `Instances`/`Number Pool` 기준으로 맞추고, 기존 `sipInstance`/`startPool` payload contract를 테스트로 고정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/properties/start-pool-properties.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/start-pool-node.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
- Read Context:
  - `docs/v3/designs/2026-04-29-v3-start-palette-instance-label.md`
  - `docs/ARCHITECTURE.md`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/lib/validation.test.ts`
  - `cd frontend && npm run build`
  - manual: `/flow` palette에서 `Instances` 섹션 아래 `Start`와 `Number Pool`이 보이고, `Commands`에는 command node만 남는지 확인
- Parallel-safe: no

## Notes
- `Start`의 persisted/runtime type은 계속 `sipInstance`다.
- `Number Pool`의 persisted/runtime type은 계속 `startPool`다.
- `Number Pool`이 너무 일반적으로 보이면 후속 copy-only 변경으로 `DN Pool`을 선택할 수 있지만, 이번 plan의 기본값은 더 넓게 읽히는 `Number Pool`이다.
- 현재 root worktree에는 palette separation 관련 수정이 이미 존재하므로, exec-plan implementation은 그 변경을 보존하거나 재적용하는 방식으로 진행해야 한다.
