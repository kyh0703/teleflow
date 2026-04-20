# Frontend Visual Theme Refresh

## Goal
- `docs/DESIGN.md` 방향에 맞춰 frontend의 전역 색상 토큰과 핵심 flow workspace surface를 재정비하고, builder/palette/node chrome까지 일관된 visual system으로 묶어 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/DESIGN.md`
- `docs/v3/designs/2026-04-17-v3-frontend-visual-theme-refresh.md`

## Workspace
- Branch: feat/v3-frontend-visual-theme-refresh
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: design doc 기준으로 light/dark theme token과 workspace chrome의 background, border, accent, interactive hierarchy를 재정의한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/index.css`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/flow-console-panel.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
- Read Context:
  - `docs/DESIGN.md`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/components/ui/button.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow와 /settings에서 sidebar, scenario tree, toolbar, console의 색상 계층과 대비를 확인`
- Parallel-safe: no

### Task T2
- Goal: builder node/palette surface와 category accent를 pastel 기반으로 보강하고, 기존 선택/상태 표현과 사용자 변경을 유지한 채 readibility를 높인다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - 필요 시 관련 builder presentation 테스트 파일
- Read Context:
  - `docs/v3/designs/2026-04-17-v3-frontend-visual-theme-refresh.md`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow builder에서 palette item, node card, selection, category accent가 일관되고 title casing/user 변경이 유지되는지 확인`
- Parallel-safe: no

## Notes
- 이미 존재하는 `node-shell.tsx` 로컬 변경은 revert하지 않고 visual refresh 안으로 흡수한다.
- 이번 plan은 visual refresh에만 집중하며 기능 동작 계약이나 backend/schema는 건드리지 않는다.
