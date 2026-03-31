# Builder Unified Selection Color

## Goal
- scenario builder의 `SIP Instance`, `Command`, `Event` node selection state를 category/icon accent와 분리된 공통 selection 색상으로 통일한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-builder-unified-selection-color.md`
- `docs/v2/designs/2026-03-31-v2-builder-node-icon-accent.md`
- `docs/v2/designs/2026-03-30-v2-builder-node-category-colors.md`

## Workspace
- Branch: feat/v2-builder-unified-selection-color
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: 공통 `NodeShell` selection style을 tone accent와 분리하고 관련 node 테스트를 새 규칙에 맞게 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx
  - cd frontend && npm run build
- Parallel-safe: no

## Notes
- `node-shell.tsx`가 모든 대상 node의 selection affordance를 공유하므로 공통 shell 규칙을 먼저 바꾸고 테스트를 함께 정리하는 단일 task가 안전하다.
