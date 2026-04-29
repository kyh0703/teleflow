# Start Port Default Auto

## Goal
- Start 포트 설정의 기본 모드를 자동으로 고정하고, 수동 포트가 비어 있는 기존 데이터가 실행 전 required field validation을 막지 않게 한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
- frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts
- frontend/src/features/scenario/components/scenario-tree.tsx
- frontend/src/features/scenario/builder/lib/validation.ts
- internal/engine/graph.go

## Workspace
- Branch: fix/v3-start-port-default-auto
- Base: main
- Isolation: required
- Created by: manual fix-bug recovery via git-worktree

## Task Graph
### Task T1
- Goal: Start 포트 설정 UI를 자동/수동 선택으로 바꾸고 기본값을 자동으로 둔다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx
  - frontend/src/lib/i18n/messages.ts
- Read Context:
  - docs/v3/completed/start-local-port-only.md
  - frontend/src/components/ui/select.tsx
- Checks:
  - cd .worktrees/fix-v3-start-port-default-auto/frontend && npm exec vitest -- src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/lib/local-endpoint.test.ts src/features/scenario/builder/lib/validation.test.ts --run
  - cd .worktrees/fix-v3-start-port-default-auto/frontend && npm run build
- Parallel-safe: no

### Task T2
- Goal: 빈 수동 포트가 남은 기존 Start/Number Pool 데이터를 자동 모드로 정규화해 실행 전 validation과 backend graph parsing이 같은 계약을 사용하게 한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/lib/local-endpoint.ts
  - frontend/src/features/scenario/builder/lib/local-endpoint.test.ts
  - frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts
  - frontend/src/features/scenario/components/scenario-tree.tsx
  - frontend/src/features/scenario/builder/lib/validation.test.ts
  - internal/engine/graph.go
  - internal/engine/graph_test.go
- Read Context:
  - frontend/src/features/scenario/builder/lib/validation.ts
  - internal/engine/graph.go
- Checks:
  - cd .worktrees/fix-v3-start-port-default-auto/frontend && npm exec vitest -- src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/lib/local-endpoint.test.ts src/features/scenario/builder/lib/validation.test.ts --run
  - cd .worktrees/fix-v3-start-port-default-auto/frontend && npm run build
  - cd .worktrees/fix-v3-start-port-default-auto && go test ./internal/engine
- Parallel-safe: no

## Notes
- 이전 fix-bug turn이 중간에 방향 전환되며 design/plan handoff 없이 worktree 구현이 진행되어, finishing-plan 실행을 위해 이 plan을 사후 복구했다.
- `useCustomLocalEndpoint: true` 상태라도 `localPort`가 비어 있으면 자동 모드로 간주한다.
- 수동 모드에서 숫자가 아닌 포트나 범위 밖 포트는 기존처럼 invalid로 유지한다.
