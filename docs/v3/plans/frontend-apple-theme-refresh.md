# Frontend Apple Theme Refresh

## Goal
- `docs/DESIGN.md`의 Apple-inspired palette와 surface role을 TeleFlow frontend에 반영해, 기존 pastel/gradient tone을 black/light-gray/Apple-blue 중심의 restrained 작업 스타일로 전환한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/DESIGN.md`
- `docs/v3/designs/2026-04-23-v3-frontend-apple-theme-refresh.md`
- `docs/v3/completed/frontend-visual-theme-refresh.md`

## Workspace
- Branch: feat/v3-frontend-apple-theme-refresh
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 전역 theme token, typography fallback, focus/selection/scrollbar/button primitive를 새 neutral/blue design system에 맞춘다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/index.css`
  - `frontend/src/components/modal/modal.tsx`
  - `frontend/src/components/ui/badge.tsx`
  - `frontend/src/components/ui/button.tsx`
  - `frontend/src/components/ui/dialog.tsx`
  - `frontend/src/components/ui/context-menu.tsx`
  - `frontend/src/components/ui/dropdown-menu.tsx`
  - `frontend/src/components/ui/table.tsx`
  - `frontend/src/components/route-pending.tsx`
  - 관련 primitive test가 필요하면 `frontend/src/components/ui/*.test.tsx`
- Read Context:
  - `docs/DESIGN.md`
  - `docs/v3/designs/2026-04-23-v3-frontend-apple-theme-refresh.md`
  - `frontend/src/components/ui/button.tsx`
  - `frontend/src/components/ui/theme-toggle.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/components/ui/theme-toggle.test.tsx`
  - `cd frontend && npm run build`
  - `manual: light/dark root background에서 pastel radial gradients가 사라지고 focus ring/selection/primary button이 #0071e3 계열로 보이는지 확인`
- Parallel-safe: no

### Task T2
- Goal: app shell과 settings/console surface를 새 black/light-gray rhythm과 restrained border/shadow 체계로 정리한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/layouts/flow-console-panel.tsx`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/flow.$id.tsx`
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/update/components/update-settings-card.tsx`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/layouts/app-sidebar.test.tsx`
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - `frontend/src/layouts/settings-layout.test.tsx`
- Read Context:
  - `docs/DESIGN.md`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/settings-layout.test.tsx src/routes/-flow.index.test.tsx src/routes/-flow.$id.test.tsx src/routes/-settings.general.test.tsx src/features/settings/components/settings-panel.test.tsx src/features/update/components/update-settings-card.test.tsx src/features/execution/components/execution-log.test.tsx src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow와 /settings에서 sidebar, settings shell, console panel이 neutral surface hierarchy로 읽히고 navigation click targets가 유지되는지 확인`
- Parallel-safe: no

### Task T3
- Goal: scenario tree, builder toolbar, node palette, node shell, branch edge presentation을 새 interaction accent와 neutral surface role에 맞춰 재조정한다.
- Depends on:
  - T1
  - T2
- Write Scope:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-minimap.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Read Context:
  - `docs/DESIGN.md`
  - `docs/v3/completed/builder-edge-design-colors.md`
  - `docs/v3/completed/frontend-visual-theme-refresh.md`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/edges/branch-edge.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow/:id에서 scenario selection, toolbar primary action, palette item, node selected/running/failed states, branch edge labels가 blue/neutral role에 맞고 text overlap 없이 보이는지 확인`
- Parallel-safe: no

## Notes
- 이번 plan은 visual styling만 다루며 SIP/backend/scenario contract는 변경하지 않는다.
- `docs/DESIGN.md`의 Apple-inspired color roles는 따르되, TeleFlow는 productivity desktop app이므로 full marketing hero/product section layout으로 바꾸지 않는다.
- 구현 중 사용자가 이미 수정한 `docs/DESIGN.md`와 다른 로컬 변경은 되돌리지 않는다.
