# Builder Node Border Selection Alignment

## Goal
- builder node shell border와 selected frame treatment를 reference 방향으로 정리해 XYFlow selection 인상과 더 잘 맞춘다.

## Workspace
- Branch: feat/v2-builder-node-border-selection-alignment
- Base: main
- Isolation: required

## Task Graph
### Task T1
- Goal: `NodeShell` outer/inner radius와 border styling을 reference 방향으로 조정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-06-v2-builder-node-border-selection-alignment.md`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: node shell 테스트 contract와 build를 새 border treatment 기준으로 재검증한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Checks:
  - `cd frontend && npm run build`
  - `manual: /flow/:id에서 node 기본/selected 상태가 reference처럼 더 단단한 frame 인상으로 보이는지 확인`
- Parallel-safe: no
