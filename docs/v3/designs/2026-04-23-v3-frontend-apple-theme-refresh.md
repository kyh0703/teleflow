---
feature: frontend-apple-theme-refresh
status: plan_ready
created_at: 2026-04-23T13:12:33+09:00
---

# Frontend Apple Theme Refresh

## Goal

- `docs/DESIGN.md`의 Apple-inspired black/light-gray/Apple-blue design system을 기준으로 TeleFlow frontend의 전역 색상 토큰과 핵심 작업 화면 chrome을 다시 맞춘다.
- 기존 Miro-inspired pastel/gradient tone을 제거하고, neutral section rhythm, single blue interactive accent, restrained surface elevation 중심의 작업 스타일로 전환한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/DESIGN.md`
- Existing system facts:
  - active version은 `v3`다.
  - `frontend/src/index.css`는 현재 pastel blue, warm off-white, gradient background, multi-accent chart colors를 사용한다.
  - `docs/v3/completed/frontend-visual-theme-refresh.md`는 이전 Miro-inspired refresh 이력이며 이번 작업은 그 결과를 새 design doc 방향으로 재조정하는 후속 feature다.
  - 주요 visual surface는 `app-sidebar`, `flow-console-panel`, `scenario-tree`, `canvas-toolbar`, builder node/palette 계층에 흩어져 있다.
  - TeleFlow는 Wails desktop productivity app이므로 landing/hero page로 바꾸지 않고 `/flow`, `/settings`, builder 작업 효율을 유지해야 한다.
  - 구현 시 app UI readability를 우선하며, design doc의 palette와 role은 따르되 좁은 tool chrome에서 과도한 product-marketing layout은 적용하지 않는다.
- User brief:
  - `docs/DESIGN.md파일이 바뀌었거든 이 배색으로 우리 작업 스타일 바꿔줄래?`

## Plan Handoff
### Scope for Planning
- `frontend/src/index.css`에서 light/dark CSS tokens를 새 design doc 기준으로 재정의한다.
  - light: `#f5f5f7` page/surface, `#ffffff` cards, `#1d1d1f` text, `#0071e3` primary/focus.
  - dark: `#000000` app backdrop, `#242426`-`#2a2a2d` surfaces, `#ffffff` text, `#2997ff` readable links.
  - 기존 pastel radial gradients와 multiple accent feel은 제거한다.
- shared UI primitives가 토큰 변경을 자연스럽게 받도록 `button`, focus ring, selection, scrollbar, card/surface radius를 점검한다.
- flow workspace 주요 chrome에 새 neutral rhythm을 적용한다.
  - sidebar/navigation: dark translucent or near-black glass-like rail where appropriate.
  - scenario tree/settings panels: light gray/white surface hierarchy with blue reserved for selection and interaction.
  - console/timeline/footer: dark-neutral surfaces with high contrast text and restrained borders.
  - canvas toolbar: blue primary action, neutral secondary controls, focus states.
- builder palette, node shell, edge/status colors를 새 palette 안에서 정리한다.
  - category colors는 기능 구분에 필요한 최소 수준으로 유지하고, primary interaction accent는 blue로 통일한다.
  - selected/hover/focus/running states가 border-heavy 또는 multi-color-heavy로 흐르지 않게 한다.
- existing behavior, scenario data contracts, SIP execution flows, routing, storage는 변경하지 않는다.

### Success Criteria
- 앱 전역에서 기존 pastel/gradient/Miro tone이 사라지고 `#000000`, `#f5f5f7`, `#1d1d1f`, `#0071e3` 중심의 neutral/blue theme가 보인다.
- blue 계열은 primary action, selected/focus/link 같은 interactive role에 집중되어 있고 decorative accent처럼 남용되지 않는다.
- `/flow` workspace의 sidebar, scenario tree, builder canvas toolbar, node/palette, console/timeline이 같은 surface hierarchy로 읽힌다.
- `/settings` 화면도 같은 token system을 사용하며 light/dark mode에서 contrast가 유지된다.
- 기존 tests/build가 통과하고, 이번 변경은 visual styling 범위에 머문다.

### Non-Goals
- backend, Wails binding, SIP engine, scenario runner 변경
- node/edge execution semantics, scenario schema, persistence contract 변경
- 새 route, landing page, marketing hero, product photography asset 추가
- custom font 파일 추가 또는 font asset 교체
- 전체 shadcn component rewrite

### Open Questions
- 없음. 현재 brief와 `docs/DESIGN.md`만으로 planning 가능한 visual refresh slice다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/settings-layout.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/node-palette.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow`, `/flow/:id`, `/settings/general`, `/settings/sip`에서 light/dark mode를 확인한다.
- manual: selection, hover, keyboard focus, running/failed status, disabled state가 blue/neutral role에 맞고 text overlap 없이 보이는지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - global tokens/base: `frontend/src/index.css`, `frontend/src/components/ui/button.tsx`
  - shell surfaces: `frontend/src/layouts/app-sidebar.tsx`, `frontend/src/layouts/settings-layout.tsx`, `frontend/src/layouts/flow-console-panel.tsx`
  - scenario chrome: `frontend/src/features/scenario/components/scenario-tree.tsx`, `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`, `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - builder nodes/edges: `frontend/src/features/scenario/builder/lib/node-category-theme.ts`, `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`, `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/index.css`
  - `frontend/src/components/ui/button.tsx`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
  - shared tests that assert exact class names or accessible names
- Likely sequential dependencies:
  - token/base refresh first, shell surfaces second, scenario/builder chrome third, tests/build/manual visual pass last.
