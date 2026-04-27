# Notices Page Scroll Area

## Goal
- `/flow` notice preview와 `/flow/notices` full list가 모두 명시적인 `ScrollArea` 기반 scroll container를 갖도록 수정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-27-v3-notices-page-scroll-area.md`
- `docs/v3/designs/2026-04-27-v3-notices-full-page-scroll.md`
- `docs/v3/completed/notices-full-page-scroll.md`
- `frontend/src/routes/flow.index.tsx`
- `frontend/src/routes/flow.notices.tsx`

## Workspace
- Branch: fix/v3-notices-page-scroll-area
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: ScrollArea component를 추가하고 `/flow` preview와 `/flow/notices` list에 bounded scroll area를 적용한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/components/ui/scroll-area.tsx`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/flow.notices.tsx`
  - `frontend/src/routes/-flow.index.test.tsx`
  - `frontend/src/routes/-flow.notices.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-27-v3-notices-page-scroll-area.md`
  - `frontend/src/components/ui/select.tsx`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/flow.notices.tsx`
- Checks:
  - cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.notices.test.tsx
  - cd frontend && npm exec vitest run src/features/scenario/hooks/use-current-flow-scenario.test.tsx
  - cd frontend && npm run build
  - manual: /flow preview와 /flow/notices list가 각각 내부 스크롤 영역으로 보이고 wheel scroll이 동작하는지 확인한다.
- Parallel-safe: no

## Notes
- `/flow/notices` outer section scroll은 유지하되 list card 내부에도 bounded scroll area를 둔다.
- 새 dependency는 추가하지 않는다.
