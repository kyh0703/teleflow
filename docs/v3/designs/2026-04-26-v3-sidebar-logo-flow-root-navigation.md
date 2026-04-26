---
feature: sidebar-logo-flow-root-navigation
status: plan_ready
created_at: 2026-04-26T20:20:28+09:00
---

# Sidebar Logo Flow Root Navigation

## Goal

사이드바 상단 로고를 선택하면 현재 route와 관계없이 flow root page(`/flow`)로 이동하게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - sidebar navigation은 `frontend/src/layouts/app-sidebar.tsx`에서 `useNavigate`와 `usePersistFlowSession`을 사용한다.
  - root route(`/`)는 `frontend/src/routes/index.tsx`에서 `/flow`로 redirect한다.
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`가 sidebar route navigation guard를 검증한다.
- Bug brief:
  - "사이드바 로고선택해도 flow 루트페이지로안가 확인좀해줘"
- Reproduction:
  - `/flow/:id`처럼 scenario가 열린 상태에서 sidebar 상단 로고를 클릭한다.
  - 기대와 달리 flow root page로 이동하지 않는다.
- Expected vs Actual:
  - Expected: 로고 클릭 시 dirty flow session 저장 guard를 거친 뒤 `/flow` root로 이동한다.
  - Actual: 로고를 선택해도 `/flow` root로 이동하지 않는다.
- Suspected Cause:
  - 로고가 navigation control로 연결되어 있지 않거나, `/` redirect에 의존해 원하는 `/flow` root transition을 명시적으로 실행하지 않는다.
- Regression Risk:
  - scenario edit 중 로고 클릭이 dirty save guard를 우회하면 unsaved flow changes가 손실될 수 있다.
  - 로고가 별도 시각 버튼처럼 보이면 sidebar visual hierarchy가 변할 수 있다.

## Plan Handoff
### Scope for Planning
- `AppSidebar` 로고를 접근 가능한 click target으로 만들되, 시각적으로 기존 로고 이미지처럼 유지한다.
- 로고 클릭 destination은 `/flow`로 명시한다.
- 기존 `handleNavigate` persistence guard와 toast error handling을 재사용한다.
- regression test에서 dirty scenario 상태일 때 로고 클릭이 save 후 `/flow`로 navigate하는지 고정한다.

### Success Criteria
- sidebar logo click calls `navigate({ to: '/flow' })` after successful flow persistence.
- save failure blocks logo navigation.
- logo visual remains image-like, without extra visible button chrome.
- targeted sidebar guard test and frontend build pass.

### Non-Goals
- 로고 asset 자체 변경.
- `/` redirect route 변경.
- sidebar layout/theme redesign.

### Open Questions
- 없음. 사용자 의도는 flow root page(`/flow`) 이동으로 확정한다.

### Suggested Validation
- `npm exec vitest run src/layouts/app-sidebar-guard.test.tsx`
- `npm --prefix frontend run build`
- manual: `/flow/:id`에서 sidebar logo 클릭 시 `/flow` root page로 이동하는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - Sidebar navigation implementation and tests: `frontend/src/layouts/app-sidebar.tsx`, `frontend/src/layouts/app-sidebar-guard.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/routes/index.tsx`
  - theme/layout-wide sidebar files outside `AppSidebar`
- Likely sequential dependencies:
  - Add/adjust regression test first, then implement direct `/flow` navigation.
