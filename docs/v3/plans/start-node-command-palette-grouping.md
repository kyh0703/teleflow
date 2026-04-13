# Start Node Command Palette Grouping

## Goal
- builder palette에서 `Start`를 별도 상단 섹션이 아니라 `Commands` 안의 항목으로 노출하고, 기존 `sipInstance` drag/drop 계약은 그대로 유지한 채 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-13-v3-start-node-command-palette-grouping.md`
- `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
- `docs/v3/designs/2026-04-13-v3-start-node-label-start.md`

## Workspace
- Branch: feat/v3-start-node-command-palette-grouping
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: builder palette에서 `Start` 항목을 `Commands` 섹션 안으로 옮기고, 별도 섹션/구분선을 제거한 뒤 drag payload 계약과 관련 테스트를 새 구조에 맞춘다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - 필요 시 `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-13-v3-start-node-command-palette-grouping.md`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow palette에서 Start가 Commands 안에 보이고 drag 추가가 기존처럼 동작하는지 확인`
- Parallel-safe: no

## Notes
- `Start`는 palette grouping만 command 쪽에 합치며, persisted/runtime 노드 타입은 계속 `sipInstance`로 유지한다.
