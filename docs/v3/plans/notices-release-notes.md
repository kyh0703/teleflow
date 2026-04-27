# Notices Release Notes

## Goal
- `/flow` root에 공지사항/릴리즈노트 preview 디자인 요소를 추가한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-26-v3-notices-release-notes.md`
- `frontend/src/routes/flow.index.tsx`

## Workspace
- Branch: feat/v3-notices-release-notes
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `/flow` root workspace에 정적 공지사항 preview와 전체 보기 affordance를 통합한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/-flow.index.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-26-v3-notices-release-notes.md`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/components/ui/badge.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow root에서 hero 아래 공지 preview가 보이고 좁은 화면에서 깨지지 않는지 확인한다.`
- Parallel-safe: no

## Notes
- 이번 범위는 디자인 요소만 추가한다.
- SQLite cache, Wails binding, 실제 external feed 호출은 제외한다.
- 후속 기능에서 외부 HTTPS JSON feed를 프론트엔드 또는 Wails binding을 통해 연결한다.
