# Builder Round Handle Dots

## Goal
- builder 노드 핸들을 무테 원형 점으로 바꿔 더 가볍고 단순한 연결 affordance로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v2/designs/2026-04-02-v2-builder-round-handle-dots.md`
- `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`

## Workspace
- Branch: feat/v2-builder-round-handle-dots
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 공용 node handle 스타일을 원형·무테 점으로 바꾸고 관련 테스트 contract를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/limit-handle.tsx`
  - `docs/v2/designs/2026-04-02-v2-builder-round-handle-dots.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 연결 수 제한과 target/source connectability는 그대로 유지한다.
