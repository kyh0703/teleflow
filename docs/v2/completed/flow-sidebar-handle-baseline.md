# Flow Sidebar Handle Baseline

## Goal
- flow left sidebar 경계가 hover 전에도 얇은 기준선으로 보이게 하고, hover/focus 시 기존보다 더 선명한 handle affordance를 유지한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v2/designs/2026-04-01-v2-flow-sidebar-handle-baseline.md
- docs/v2/designs/2026-03-31-v2-resizable-handle-hover-gap-fix.md

## Workspace
- Branch: feat/v2-flow-sidebar-handle-baseline
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 공용 `ResizableHandle` indicator에 idle baseline을 추가하고 hover/focus 시 더 선명해지는 상태 전환을 정리한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/components/ui/resizable.tsx
- Read Context:
  - docs/v2/designs/2026-04-01-v2-flow-sidebar-handle-baseline.md
  - docs/v2/designs/2026-03-31-v2-resizable-handle-hover-gap-fix.md
- Checks:
  - cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx
- Parallel-safe: no

### Task T2
- Goal: orientation별 handle indicator의 idle/hover class contract를 테스트에 반영하고 build까지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/components/ui/resizable.test.tsx
- Read Context:
  - frontend/src/components/ui/resizable.tsx
- Checks:
  - cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx
  - cd frontend && npm run build
  - manual: /flow/:id에서 left sidebar 경계가 hover 전에도 얇게 보이고 hover 시 더 선명해지는지 확인
- Parallel-safe: no

## Notes
- idle baseline은 공간을 차지하는 새 separator가 아니라 기존 indicator visibility 조정으로 처리한다.
