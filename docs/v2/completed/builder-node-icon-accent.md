# Builder Node Icon Accent

## Goal
- scenario builder command/event node의 category 색 적용을 아이콘 accent로만 제한하고, 카드 shell은 기본 neutral 스타일로 되돌린다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v2/designs/2026-03-31-v2-builder-node-icon-accent.md

## Workspace
- Branch: feat/v2-builder-node-icon-accent
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: node shell category theme를 icon 중심으로 축소하고 command/event node 관련 테스트와 검증을 통과시킨다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/lib/node-category-theme.ts
  - frontend/src/features/scenario/builder/components/nodes/node-shell.tsx
  - frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx
  - frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx
  - frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx
- Read Context:
  - docs/v2/designs/2026-03-31-v2-builder-node-icon-accent.md
  - frontend/src/features/scenario/builder/components/nodes/command-node.tsx
  - frontend/src/features/scenario/builder/components/nodes/event-node.tsx
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx
  - cd frontend && npm run build
- Parallel-safe: no

## Notes
- scope가 작고 shared file이 겹치므로 단일 task로 유지한다.
