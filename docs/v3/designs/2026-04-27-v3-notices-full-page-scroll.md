---
feature: notices-full-page-scroll
status: plan_ready
created_at: 2026-04-27T13:49:54+09:00
---

# Notices Full Page Scroll

## Goal

- `/flow` home 공지사항 preview의 `전체 보기` affordance를 실제 전체보기 페이지로 연결한다.
- 전체보기 목적지로 `/flow/notices` 라우트를 추가해 공지/릴리즈 항목을 더 넓은 목록 화면에서 볼 수 있게 한다.
- `/flow` home preview는 항목 수가 늘어도 카드가 과도하게 커지지 않도록 내부 세로 스크롤을 지원한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-26-v3-notices-release-notes.md`
  - `docs/v3/plans/notices-release-notes.md`
- Existing system facts:
  - active version은 `v3`다.
  - 기존 slice는 `frontend/src/routes/flow.index.tsx`에 정적 `HomeNoticePreview`를 추가했지만, `전체 보기`는 `button`이고 대상 라우트가 없다.
  - 현재 preview item은 `HOME_NOTICE_ITEMS` 상수로 로컬 정의되어 있으며 실제 feed/API 연동은 후속 기능으로 남겨져 있다.
  - TanStack Router 파일 라우트는 `frontend/src/routes/flow.index.tsx`처럼 route 파일 단위로 관리된다.
  - `/flow` root는 sidebar shell 안에서 렌더링되고, scenario 선택 전 landing workspace를 보여준다.
- User brief:
  - `$add-feature 공지사항 전체보기 누르면 전체보기 페이지로 가야되는데 우리는 전체보기 페이지가 없지않아? 그리고 공지사항 뭔가 스크롤 되야될것같은데`

## Plan Handoff
### Scope for Planning
- `/flow` root 공지사항 preview를 보완한다.
  - `전체 보기`를 클릭 가능한 navigation link로 바꿔 `/flow/notices`로 이동하게 한다.
  - preview 목록 wrapper에 max height와 `overflow-y-auto`를 적용해 항목 수 증가 시 내부 스크롤이 생기게 한다.
  - 현재 정적 item shape는 전체보기 페이지에서도 재사용할 수 있게 파일 내부 또는 작은 feature-local module로 정리한다.
- `/flow/notices` 전체보기 페이지를 추가한다.
  - 같은 정적 notice/release item 데이터를 전체 목록으로 렌더링한다.
  - heading, category badge, date, title, summary를 제공하고 현재 TeleFlow UI 톤을 유지한다.
  - sidebar/workspace shell 계약을 크게 바꾸지 않는 선에서 `/flow` 하위 route로 접근 가능하게 한다.
- 테스트를 추가/갱신한다.
  - `/flow` preview에서 `전체 보기`가 `/flow/notices` 링크인지 확인한다.
  - preview list가 스크롤 가능한 컨테이너 속성을 갖는지 확인한다.
  - `/flow/notices` route component가 전체 공지 목록 heading과 item들을 렌더링하는지 확인한다.

### Success Criteria
- `/flow` home의 `전체 보기`를 누르면 `/flow/notices`로 이동할 수 있는 실제 링크/라우트가 존재한다.
- `/flow` home 공지사항 preview는 항목이 늘어도 정해진 높이 안에서 세로 스크롤된다.
- `/flow/notices`에서 공지/업데이트 항목 전체 목록을 볼 수 있다.
- 기존 `/flow` landing, scenario sidebar, workspace reset 동작은 깨지지 않는다.
- 관련 route tests와 frontend build가 통과한다.

### Non-Goals
- 실제 외부 HTTPS feed 호출
- Go backend/Wails binding 추가
- SQLite cache 또는 DB migration
- markdown editor/admin 작성 기능
- notice 상세 페이지
- unread/read 상태, pagination, filtering
- 새 npm/go dependency 추가

### Open Questions
- 실제 feed 연동 시 `/flow/notices`가 remote fetch loading/error/empty 상태를 어떻게 표시할지는 후속 feature에서 결정한다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.notices.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow`에서 `전체 보기` 클릭 시 `/flow/notices`로 이동하고, preview 목록이 좁은 높이에서 내부 스크롤되는지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - route UI: `frontend/src/routes/flow.index.tsx`, `frontend/src/routes/flow.notices.tsx`, `frontend/src/routeTree.gen.ts`
  - route detection: `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`, `frontend/src/features/scenario/hooks/use-current-flow-scenario.test.tsx`
  - route tests: `frontend/src/routes/-flow.index.test.tsx`, `frontend/src/routes/-flow.notices.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/routes/flow.index.tsx`
- Likely sequential dependencies:
  - 공지 item data shape를 먼저 정리한 뒤 preview와 전체보기 route가 같은 데이터를 사용하게 한다.
  - `/flow/notices` route 추가 후 preview `전체 보기` 링크와 테스트를 연결한다.
