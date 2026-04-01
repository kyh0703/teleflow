# Builder Dark Mode MiniMap

## Goal
- scenario builder의 dark mode minimap을 현재 canvas 톤에 맞게 조정해 기본 밝은 썸네일 인상을 없애고, viewport와 node thumbnail을 더 정돈된 dark surface로 보이게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-builder-dark-mode-minimap.md`
- `frontend/src/features/scenario/builder/components/canvas.tsx`

## Workspace
- Branch: `feat/v2-builder-dark-mode-minimap`
- Base: `main`
- Isolation: `required`
- Created by: `exec-plan via git-worktree`

## Task Graph
### Task T1
- Goal: dark/light theme에 맞는 minimap surface, node tint, viewport mask props를 canvas에 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-01-v2-builder-dark-mode-minimap.md`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: minimap prop 회귀를 테스트로 고정하고 frontend build까지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `docs/v2/designs/2026-04-01-v2-builder-dark-mode-minimap.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx`
  - `cd frontend && npm run build`
  - manual: `/flow/:id` dark mode minimap visual check
- Parallel-safe: no

## Notes
- 이번 plan은 minimap 색/표면 조정에만 한정한다.
- dark mode에서 minimap이 밝은 박스처럼 튀지 않게 하는 것이 우선이며, node 카테고리별 세부 브랜딩은 후순위다.
