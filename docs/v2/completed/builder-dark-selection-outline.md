# Builder Dark Selection Outline

## Goal
- dark mode에서 builder node selected dashed outline 대비를 높여 선택 상태를 바로 인식할 수 있게 한다.

## Workspace
- Branch: feat/v2-builder-dark-selection-outline
- Base: main
- Isolation: required

## Task Graph
### Task T1
- Goal: `NodeShell` selected outline의 dark mode border color를 더 높은 대비로 조정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-06-v2-builder-dark-selection-outline.md`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: dark mode selected outline contract를 테스트와 build에 반영한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Checks:
  - `cd frontend && npm run build`
  - `manual: dark mode /flow/:id 에서 node 선택 시 dashed outline이 더 잘 보이는지 확인`
- Parallel-safe: no
