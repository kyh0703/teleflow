# Flow Sidebar Layout Reset

## Goal
- `/flow` landing 진입 시 이전 workspace 레이아웃 상태를 비활성 기본값으로 정리하고, flow sidebar 재클릭 시 메인 진입/토글이 막히지 않도록 고친다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-flow-sidebar-layout-reset.md`

## Workspace
- Branch: feat/v2-flow-sidebar-layout-reset
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `/flow` root 진입 시 workspace panel store와 flow layout이 다른 레이아웃 패널을 기본 비활성 상태로 정리하도록 계약을 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/routes/flow.index.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-01-v2-flow-sidebar-layout-reset.md`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/layouts/flow-layout.test.tsx`
  - `frontend/src/routes/-flow.index.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/flow-layout.test.tsx src/routes/-flow.index.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: app sidebar의 flow nav guard를 조정해 `/flow` 계열 버튼 재클릭 시 메인 진입 또는 닫기 동작이 기대대로 유지되게 하고 회귀 테스트를 고정한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/app-sidebar.test.tsx`
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-01-v2-flow-sidebar-layout-reset.md`
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- session storage persistence 정책을 확대하지 말고 `/flow` root 진입 시 필요한 reset만 추가한다.
