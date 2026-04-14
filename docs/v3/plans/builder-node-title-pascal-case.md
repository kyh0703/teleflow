# Builder Node Title Pascal Case

## Goal
- builder 공통 node shell이 title casing을 덮어쓰지 않게 해, canvas에서 PascalCase 라벨이 그대로 보이도록 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-13-v3-builder-node-title-pascal-case.md`

## Workspace
- Branch: current workspace
- Base: current checkout
- Isolation: `exec-plan` CLI unavailable in this workspace, so no linked worktree was auto-created
- Created by: manual fallback from `add-feature`

## Task Graph
### Task T1
- Goal: 공통 node shell header의 uppercase 강제를 제거하고 node title 관련 테스트 기대값을 casing-preserving 동작으로 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-13-v3-builder-node-title-pascal-case.md`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/lib/event-label.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow builder canvas에서 Disconnected, Connected, MakeCall 등의 제목이 대문자 강제 없이 보이는지 확인`
- Parallel-safe: no

## Notes
- 문제는 label 생성이 아니라 title 스타일 강제이므로 alias/event contract는 그대로 둔다.
