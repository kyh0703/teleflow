# Notices Full Page Scroll

## Goal
- `/flow` 공지사항 preview의 `전체 보기`를 실제 `/flow/notices` 전체보기 페이지로 연결하고, preview 목록을 내부 스크롤 가능한 영역으로 보완한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-26-v3-notices-release-notes.md`
- `docs/v3/designs/2026-04-27-v3-notices-full-page-scroll.md`
- `docs/v3/plans/notices-release-notes.md`
- `frontend/src/routes/flow.index.tsx`
- `frontend/src/routes/-flow.index.test.tsx`

## Workspace
- Branch: feat/v3-notices-full-page-scroll
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `/flow` notice preview를 `/flow/notices` 전체보기 route와 연결하고 preview list scrolling을 구현한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/flow.notices.tsx`
  - `frontend/src/routeTree.gen.ts`
  - `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
  - `frontend/src/features/scenario/hooks/use-current-flow-scenario.test.tsx`
  - `frontend/src/routes/-flow.index.test.tsx`
  - `frontend/src/routes/-flow.notices.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-27-v3-notices-full-page-scroll.md`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/-flow.index.test.tsx`
  - `frontend/src/routes/flow.tsx`
  - `frontend/src/routes/__root.tsx`
- Checks:
  - cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.notices.test.tsx
  - cd frontend && npm exec vitest run src/features/scenario/hooks/use-current-flow-scenario.test.tsx
  - cd frontend && npm run build
  - manual: /flow에서 전체 보기 링크가 /flow/notices로 이동하고 preview 공지 목록이 내부 스크롤되는지 확인한다.
- Parallel-safe: no

## Notes
- 실제 remote feed, SQLite cache, markdown editor/admin, notice 상세 페이지는 이번 범위에서 제외한다.
- `flow.index.tsx`가 현재 notice item 데이터를 소유하므로, 구현 중 필요하면 route-local 공유 모듈로만 작게 분리한다.
