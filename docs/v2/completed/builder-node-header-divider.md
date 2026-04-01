# Builder Node Header Divider

## Goal
- builder node card를 더 작은 header strip + divider 구조로 정리하고, 우측에 휴지통 icon affordance를 추가해 시각 위계를 개선한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v2/designs/2026-04-01-v2-builder-node-header-divider.md
- docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md
- docs/v2/designs/2026-03-31-v2-builder-unified-selection-color.md

## Workspace
- Branch: feat/v2-builder-node-header-divider
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 공통 `NodeShell` header를 작은 title strip + divider 구조로 재배치하고 우측 delete icon affordance를 추가한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/components/nodes/node-shell.tsx
- Read Context:
  - docs/v2/designs/2026-04-01-v2-builder-node-header-divider.md
  - frontend/src/features/scenario/builder/components/nodes/command-node.tsx
  - frontend/src/features/scenario/builder/components/nodes/event-node.tsx
  - frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx
- Parallel-safe: no

### Task T2
- Goal: node-shell 관련 테스트를 새 header/divider/icon contract로 갱신하고 build까지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx
  - frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx
  - frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx
  - frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx
- Read Context:
  - frontend/src/features/scenario/builder/components/nodes/node-shell.tsx
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx
  - cd frontend && npm run build
  - manual: /flow/:id에서 node header strip, divider, 휴지통 icon 인상이 reference처럼 과하지 않게 보이는지 확인
- Parallel-safe: no

## Notes
- delete affordance는 우선 visual shell로 다루고 destructive behavior 확장은 이번 범위에서 제외한다.
