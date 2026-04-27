---
feature: notices-page-scroll-area
status: plan_ready
created_at: 2026-04-27T15:25:13+09:00
---

# Notices Page Scroll Area

## Goal

- `/flow/notices` 전체보기 페이지의 공지 목록이 페이지 전체 스크롤에만 의존하지 않고 명시적인 목록 스크롤 영역을 갖게 한다.
- home preview와 full notices list가 같은 scroll affordance를 사용하도록 `ScrollArea` UI component를 추가/사용한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-27-v3-notices-full-page-scroll.md`
  - `docs/v3/completed/notices-full-page-scroll.md`
- Existing system facts:
  - active version은 `v3`다.
  - PR #136은 merge되어 `main`에 `/flow/notices` route가 존재한다.
  - `/flow` home preview는 native `max-h-48 overflow-y-auto`로 내부 스크롤된다.
  - `/flow/notices` page는 outer `section`에 `overflow-auto`가 있지만 notice list card 자체는 별도 scroll container가 없다.
  - `frontend/src/components/ui/`에는 아직 `scroll-area.tsx`가 없고, 기존 shadcn-style components는 `radix-ui` umbrella import와 `cn` helper를 사용한다.
- Bug brief:
  - `$fix-bug 공지사항 페이지도 스크롤되고있는거지? ScrollArea 컴포넌트 써도되고`
- Reproduction:
  - `/flow/notices`를 열고 공지 항목이 많아지는 경우를 가정한다.
  - 현재 전체보기 목록 자체에는 `data-testid`나 명시적 scroll area가 없고, page section overflow에만 의존한다.
- Expected vs Actual:
  - Expected: home preview와 full notices list가 모두 명확한 scroll area로 렌더링되고, full page list는 card 내부에서 스크롤될 수 있다.
  - Actual: home preview만 native overflow container이고, full page list는 별도 list scroll container가 없다.
- Suspected Cause:
  - 최초 full page 구현에서 outer workspace section scroll만으로 충분하다고 보고 list card 내부 scroll constraint를 두지 않았다.
- Regression Risk:
  - `/flow` landing, `/flow/notices`, generated route tree, notice route tests.
  - 새 `ScrollArea` component가 기존 UI component style과 어긋나거나 keyboard/mouse wheel scroll을 방해할 수 있다.

## Plan Handoff
### Scope for Planning
- shadcn-style `ScrollArea` component를 `frontend/src/components/ui/scroll-area.tsx`에 추가한다.
  - 기존 UI component convention에 맞춰 `radix-ui` umbrella import와 `cn` helper를 사용한다.
  - 새 dependency는 추가하지 않는다.
- `/flow` home notice preview의 native overflow wrapper를 `ScrollArea`로 교체한다.
- `/flow/notices` full list card 내부에 bounded `ScrollArea`를 적용한다.
  - page shell outer overflow는 유지하되, list 자체도 `max-h`/viewport 기반 height와 scroll affordance를 갖게 한다.
- 테스트를 갱신/추가한다.
  - home preview에 scroll area가 렌더링되는지 확인한다.
  - `/flow/notices` full list에 scroll area가 렌더링되는지 확인한다.

### Success Criteria
- `/flow` home preview와 `/flow/notices` full list 모두 `ScrollArea` 기반 scroll container를 가진다.
- `/flow/notices`는 공지 항목이 늘어도 list card 내부에서 스크롤될 수 있다.
- 기존 route navigation, scenario route guard, route tree는 깨지지 않는다.
- targeted route tests와 build가 통과한다.

### Non-Goals
- 실제 remote feed 연동
- 공지 상세 페이지
- pagination/filtering/read state
- 새 npm/go dependency 추가
- PR #136 범위를 넘어서는 sidebar/theme refactor

### Open Questions
- 없음. ScrollArea component 추가가 가능하지 않으면 native overflow fallback으로 구현한다.

### Suggested Validation
- cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.notices.test.tsx
- cd frontend && npm exec vitest run src/features/scenario/hooks/use-current-flow-scenario.test.tsx
- cd frontend && npm run build
- manual: `/flow` preview와 `/flow/notices` list가 각각 내부 스크롤 영역으로 보이고 wheel scroll이 동작하는지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - UI component: `frontend/src/components/ui/scroll-area.tsx`
  - routes/tests: `frontend/src/routes/flow.index.tsx`, `frontend/src/routes/flow.notices.tsx`, `frontend/src/routes/-flow.index.test.tsx`, `frontend/src/routes/-flow.notices.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/routes/flow.index.tsx`
- Likely sequential dependencies:
  - `ScrollArea` component를 먼저 추가한 뒤 route UI와 tests를 갱신한다.
