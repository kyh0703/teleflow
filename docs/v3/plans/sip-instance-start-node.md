# SIP Instance Start Node

## Goal
- builder 시작점을 `SIP Instance`가 아니라 `Start Node`로 노출하면서도, 기존 scenario schema와 engine runtime contract는 유지하는 vertical slice를 구현하고 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
- `docs/v2/designs/2026-04-06-v2-sip-instance-run-scope.md`
- `docs/v3/designs/2026-04-09-v3-sip-instance-register-runtime-sync.md`

## Workspace
- Branch: feat/v3-sip-instance-start-node
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 내부 compatibility contract를 고정해 persisted/runtime 식별자는 계속 `sipInstance`를 유지하고, rename 이후에도 기존 scenario load/parse/run이 깨지지 않도록 기반을 정리한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `internal/engine/graph.go`
  - `internal/engine/graph_test.go`
  - 관련 compatibility assertions가 필요한 frontend test
- Read Context:
  - `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
  - `docs/ARCHITECTURE.md`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
- Checks:
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: builder canvas에서 보이는 시작점 명칭과 node presentation을 `Start Node` 기준으로 통일하고, palette와 node header에서 설정 오브젝트보다 시작점 역할이 먼저 읽히게 만든다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-minimap.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Parallel-safe: no

### Task T3
- Goal: properties panel, validation 문구, helper copy를 `Start Node` 기준으로 정리하고, 사용자가 선택한 SIP 설정을 참조하는 시작점이라는 모델을 UI에서 이해할 수 있게 만든다.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/hooks/use-validation.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - 관련 i18n/copy source
- Read Context:
  - `frontend/src/features/scenario/builder/components/properties/command-assignment-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties-panel.tsx`
  - `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/lib/validation.test.ts`
  - `cd frontend && npm run build`
  - `manual: /flow 에서 Start Node properties와 validation copy가 일관되게 보이는지 확인`
- Parallel-safe: no

## Notes
- builder-visible rename이 schema migration으로 번지지 않도록, 사용자 가시 용어와 내부 식별자를 분리하는 방향을 우선한다.
- 수동 확인 시 기존 scenario를 다시 열어 실행해 rename 외 회귀가 없는지 반드시 확인한다.
