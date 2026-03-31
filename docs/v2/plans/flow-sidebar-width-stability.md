# Flow Sidebar Width Stability

## Goal
- `/flow` 초기 화면에서 `/flow/$id` 편집 화면으로 전환될 때 좌측 시나리오 패널 폭이 안정적으로 유지되도록 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-flow-sidebar-width-stability.md`

## Workspace
- Branch: feat/v2-flow-sidebar-width-stability
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Baseline
- Command: `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.$id.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
- Expected: current route and builder layout tests pass before the sidebar width stabilization patch.

## Task Graph
### Task T1
- Goal: flow empty shell, route pending shell, scenario builder가 같은 좌측 패널 폭 기준을 사용하도록 정리하고 관련 테스트를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/flow-workspace-layout.ts`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/flow.$id.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/routes/-flow.index.test.tsx`
  - `frontend/src/routes/-flow.$id.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Read Context:
  - `docs/v2/designs/2026-03-31-v2-flow-sidebar-width-stability.md`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/components/ui/resizable.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.$id.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.$id.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - manual `/flow` -> scenario click -> `/flow/$id` 전환 시 좌측 패널 폭 변화 확인

## Notes
- empty shell의 `w-80`과 builder의 `%` 기반 sidebar default를 그대로 두면 진입 직후 폭 차이가 커진다.
- pending 상태도 같은 footprint를 유지해야 시각적 점프가 줄어든다.
