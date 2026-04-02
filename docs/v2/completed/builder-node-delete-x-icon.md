# Builder Node Delete X Icon

## Goal
- builder node header delete affordance를 휴지통에서 `X` 아이콘으로 바꿔 더 가볍고 깔끔한 header 인상을 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v2/designs/2026-04-02-v2-builder-node-delete-x-icon.md`
- `docs/v2/designs/2026-04-01-v2-builder-node-header-divider.md`

## Workspace
- Branch: feat/v2-builder-node-delete-x-icon
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 공용 node header delete icon을 `X`로 교체하고 관련 테스트 contract를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-02-v2-builder-node-delete-x-icon.md`
  - `docs/v2/designs/2026-04-01-v2-builder-node-header-divider.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- button semantics는 그대로 두고 icon affordance만 바꾼다.
