---
feature: flow-builder-sidebar-rail-visual-regression
status: plan_ready
created_at: 2026-04-23T14:35:00+09:00
---

# Flow Builder Sidebar Rail Visual Regression

## Goal

Flow builder에서 command palette 왼쪽의 global app sidebar가 별도의 의도치 않은 검은 sidebar처럼 읽히는 Apple theme refresh 회귀를 줄인다. 전역 navigation rail 자체는 유지하되, builder palette와 shell chrome이 하나의 작업 공간으로 자연스럽게 이어지게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/DESIGN.md`
  - `docs/v3/designs/2026-04-23-v3-frontend-apple-theme-refresh.md`
  - `docs/v3/designs/2026-04-22-v3-sidebar-status-bar-version-copyright.md`
- Existing system facts:
  - active version은 `v3`다.
  - `frontend/src/layouts/app-sidebar.tsx`는 flow/settings 전역 navigation rail을 렌더링한다.
  - 최신 main은 app version/copyright를 `frontend/src/layouts/app-status-footer.tsx`로 분리했고, sidebar 안에는 status text가 없어야 한다.
  - Apple theme refresh는 sidebar를 near-black glass rail로 바꾸면서 builder palette 옆에서 강한 검은 열처럼 보이게 만들었다.
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`와 `frontend/src/layouts/flow-layout.tsx`가 sidebar 바로 옆 작업 영역의 첫 시각 표면이다.
  - 사용자가 제공한 screenshot에서 left app rail이 command palette 옆 별도 sidebar처럼 강하게 보이며, 하단 status/footer 텍스트도 좁은 chrome에서 눌려 보인다.
- Bug brief:
  - `$fix-bug [Image #1] 여기 옆에 사이드바는 의도한거야?`
- Reproduction:
  - PR #132 Apple theme refresh 계열 UI를 실행한다.
  - `/flow/:id` builder 화면에서 left app rail, command palette, canvas를 확인한다.
  - command palette 왼쪽의 dark vertical rail이 palette보다 먼저 시선을 끄는 별도 sidebar처럼 보이는지 확인한다.
- Expected vs Actual:
  - Expected: left rail은 전역 navigation으로 존재하되 builder palette와 같은 app shell 일부로 읽히고, status/footer는 별도 footer 영역에서 작고 안정적으로 보인다.
  - Actual: left rail이 매우 어두운 독립 sidebar처럼 보이고, palette와의 surface hierarchy가 어색해 사용자가 의도된 UI인지 묻게 된다.
- Suspected Cause:
  - Apple theme refresh에서 `AppSidebar`를 `bg-black/80` + white icon rail로 강하게 만들었고, `NodePalette`는 light card-like panel로 유지되어 두 surface 사이 대비가 과해졌다.
  - status footer 분리 작업과 theme refresh PR의 merge conflict 이후 sidebar와 footer의 visual contract가 충분히 재조정되지 않았다.
- Regression Risk:
  - sidebar의 accessible labels, navigation click targets, console/settings behavior를 깨면 flow workspace 진입과 settings 접근이 회귀할 수 있다.
  - status footer 위치/크기를 바꾸면 version/copyright 표시 또는 app shell height 계산이 흔들릴 수 있다.
  - palette width, scroll, drag source behavior를 바꾸면 scenario builder 사용성이 회귀할 수 있다.

## Plan Handoff
### Scope for Planning
- `AppSidebar`가 의도된 global navigation rail임은 유지한다.
- `/flow/:id` builder에서 rail이 과도한 black block으로 보이지 않도록 sidebar/background/border/hover/active treatment를 재조정한다.
- `AppStatusFooter`가 sidebar 안에 들어가지 않고 app shell footer로 안정적으로 남는지 확인한다.
- `NodePalette`와 left rail 사이의 surface hierarchy를 조정해 한 작업 공간의 chrome으로 읽히게 한다.
- 기존 navigation, panel toggle, drag/drop, scenario persistence behavior는 변경하지 않는다.

### Success Criteria
- screenshot의 command palette 왼쪽 rail이 의도치 않은 별도 sidebar처럼 보이지 않는다.
- left rail icon buttons는 여전히 명확한 navigation affordance와 active/hover/focus state를 가진다.
- version/copyright는 `AppStatusFooter`에서만 표시되고 sidebar 안에 겹치거나 눌리지 않는다.
- `/flow`, `/flow/:id`, `/settings`의 shell layout에서 text overlap, clipped status text, unexpected horizontal shift가 없다.
- 관련 sidebar/status/footer/palette tests와 frontend build가 통과한다.

### Non-Goals
- global navigation rail 제거
- icon set, route list, command palette item taxonomy 변경
- scenario builder drag/drop behavior 변경
- SIP/backend/Wails binding/API 변경
- Apple theme 전체 재작업 또는 docs/DESIGN.md 재작성

### Open Questions
- 없음. 사용자의 screenshot과 질문으로 visual regression 범위를 정할 수 있다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-status-footer.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/routes/-flow.$id.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 command palette 왼쪽 rail이 app chrome으로 읽히며, status footer가 하단에서 잘리지 않는지 확인
- manual: `/settings/general`에서 sidebar active state와 footer 위치가 유지되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - Shell rail/footer: `frontend/src/layouts/app-sidebar.tsx`, `frontend/src/layouts/app-status-footer.tsx`, `frontend/src/layouts/flow-layout.tsx`, related tests
  - Builder palette surface: `frontend/src/features/scenario/builder/components/node-palette.tsx`, related tests
- Shared files to avoid touching in parallel:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
- Likely sequential dependencies:
  - confirm shell contract first, then tune palette adjacency, then update tests/build/manual screenshot check.
