# Builder Edge Design Colors

## Goal
- scenario builder edge와 connection preview 색상을 `docs/DESIGN.md`의 interactive/red palette에 맞게 조정하고 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/DESIGN.md`
- `docs/v3/designs/2026-04-22-v3-builder-edge-design-colors.md`

## Workspace
- Branch: feat/v3-builder-edge-design-colors
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: builder edge renderer, connection preview, and tests를 DESIGN palette 기반 색상 contract로 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Read Context:
  - `docs/DESIGN.md`
  - `docs/v3/designs/2026-04-22-v3-builder-edge-design-colors.md`
  - `docs/v3/completed/builder-selection-visibility.md`
  - `docs/v3/completed/continuous-edge-flow-animation-during-execution.md`
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/edges/branch-edge.test.tsx src/features/scenario/builder/components/canvas.test.tsx
  - cd frontend && npm run build
  - manual: /flow/:id에서 기본 edge, selected edge, failure edge, 새 연결 preview가 DESIGN palette와 어울리는지 확인
- Parallel-safe: no

## Notes
- 기본 edge는 DESIGN의 primary interactive Blue 450 `#5b76fe`를 사용한다.
- selected edge는 DESIGN의 actionable pressed `#2a41b6`를 사용한다.
- failure branch는 DESIGN의 red/coral role을 사용하되 label readability를 유지한다.
- PR: https://github.com/kyh0703/tele-flow/pull/123
