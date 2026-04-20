---
feature: frontend-visual-theme-refresh
status: plan_ready
created_at: 2026-04-17T11:03:00+09:00
---

# Frontend Visual Theme Refresh

## Goal

- `docs/DESIGN.md`의 Miro-inspired 방향을 기준으로 frontend 전반의 색상, 대비, surface 계층을 다시 정리해 flow workspace와 settings 화면이 더 일관되고 의도적인 시각 톤을 가지게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/DESIGN.md`
- Existing system facts:
  - `frontend/src/index.css`는 아직 shadcn 기본 neutral token에 가까운 색상 체계를 사용하고 있어 design doc의 blue 450 / pastel accent / near-black 대비가 반영되지 않았다.
  - `frontend/src/layouts/app-sidebar.tsx`, `frontend/src/layouts/flow-console-panel.tsx`, `frontend/src/features/scenario/components/scenario-tree.tsx`는 flow workspace 주요 chrome을 구성하며 현재 muted/background 위주의 기본 토큰에 의존한다.
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`와 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`는 builder node/palette 톤을 나누는 핵심 파일이지만 surface 계층과 accent 사용이 아직 얕다.
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`는 상단 툴바의 action chrome을 직접 정의하고 있어 전체 테마 refresh에 맞춘 재조정이 필요하다.
  - 현재 repo에는 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx` 관련 사용자 변경이 있으므로 refresh 작업은 그 변경을 되돌리지 않고 흡수해야 한다.
- User brief:
  - `docs/DESINGS.md보고 우리 프론트 색상이랑 다 전체적으로 개선해줘`

## Plan Handoff
### Scope for Planning
- `frontend/src/index.css`에서 light/dark 토큰을 `docs/DESIGN.md` 방향에 맞게 재정의하고 background, foreground, border, accent, sidebar, ring 계층을 다시 맞춘다.
- flow workspace 주요 chrome인 sidebar, scenario tree, console panel, toolbar에 새 토큰과 surface 계층을 적용해 시각적 일관성을 만든다.
- builder palette/node shell tone을 pastel accent 기반으로 보강해 node category 구분과 선택/hover/readability를 함께 개선한다.
- 기존 라우팅, 저장/실행, scenario CRUD, builder contract 같은 동작 로직은 유지하고 이번 작업은 visual refresh에만 한정한다.

### Success Criteria
- light/dark theme 모두에서 기존 기본 shadcn 느낌이 줄고 `docs/DESIGN.md` 기준의 near-black text, blue primary, soft pastel surface 계층이 일관되게 보인다.
- flow workspace의 sidebar, scenario tree, console, toolbar, builder node/palette가 서로 어울리는 색상 체계로 정리된다.
- node category별 구분감과 선택/hover 상태의 가독성이 좋아진다.
- 기존 frontend 동작 회귀 없이 관련 테스트와 build가 통과한다.

### Non-Goals
- 새로운 라우트, 기능, 상태 관리 추가
- backend contract, execution payload, scenario data schema 변경
- typography asset 교체나 custom font 파일 추가
- 전체 컴포넌트 라이브러리의 전면 재작성

### Open Questions
- 없음. 이번 slice는 visual refresh 범위를 global theme + 핵심 flow surfaces로 제한해 단일 plan으로 닫는다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow와 /settings에서 light/dark theme 모두 확인해 sidebar, scenario tree, toolbar, console, node/palette 색감과 대비가 일관적인지 점검`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/index.css`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/flow-console-panel.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/index.css`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - shared layout files under `frontend/src/layouts/`
- Likely sequential dependencies:
  - global token 재정의 후 major chrome 적용, 마지막에 builder node/palette 세부 tone을 맞추는 순서가 가장 안전하다.
