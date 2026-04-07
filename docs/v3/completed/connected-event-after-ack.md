# Connected Event After ACK

## Goal
- `CONNECTED` event를 backend와 builder 양쪽에 추가해서, 시나리오가 `RINGING` 다음에 실제 연결 성립까지 기다릴 수 있는 최소 vertical slice를 구현하고 검증 가능한 상태로 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md
- internal/pkg/eventhandler/types.go
- internal/engine/types.go
- internal/engine/graph.go
- internal/engine/executor.go
- internal/binding/engine_binding.go
- frontend/src/features/scenario/builder/types/scenario.ts
- frontend/src/features/scenario/builder/lib/event-label.ts
- frontend/src/features/scenario/builder/components/node-palette.tsx
- frontend/src/features/scenario/builder/lib/validation.ts

## Workspace
- Branch: feat/v3-connected-event-after-ack
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend event contract와 executor wait path에 `CONNECTED`를 추가하고, call setup 중 실제 연결 성립 시점에 event bus가 이를 발행하도록 만들어 regression test로 고정한다.
- Depends on:
  - none
- Write Scope:
  - internal/pkg/eventhandler/types.go
  - internal/engine/types.go
  - internal/engine/graph.go
  - internal/engine/executor.go
  - internal/engine/engine.go
  - internal/engine/*_test.go
  - internal/binding/engine_binding.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md
  - internal/engine/instance_manager.go
  - internal/engine/integration_test.go
- Checks:
  - go test ./internal/engine ./internal/binding -count=1
  - manual: 발신/수신 기본 호 시나리오에서 ACK 이후 `CONNECTED` event가 unblock되는지 확인
- Parallel-safe: no

### Task T2
- Goal: scenario builder가 `CONNECTED`를 backend-supported event와 동일하게 노출하고 저장/검증/라벨링하도록 갱신한 뒤 관련 UI tests를 통과시킨다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/types/scenario.ts
  - frontend/src/features/scenario/builder/lib/event-label.ts
  - frontend/src/features/scenario/builder/components/node-palette.tsx
  - frontend/src/features/scenario/builder/components/nodes/event-node.tsx
  - frontend/src/features/scenario/builder/lib/validation.ts
  - frontend/src/features/scenario/builder/components/node-palette.test.tsx
  - frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx
  - frontend/src/features/scenario/builder/components/scenario-builder.test.tsx
  - frontend/src/features/scenario/builder/lib/validation.test.ts
- Read Context:
  - docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md
  - frontend/src/features/scenario/builder/lib/backend-contract.ts
  - frontend/src/features/scenario/builder/components/properties-panel.tsx
- Checks:
  - cd frontend && npx vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/lib/validation.test.ts
- Parallel-safe: no

## Notes
- `CONNECTED`의 실제 발행 기준은 가능하면 ACK 관측 완료를 우선하고, 구현 중 diago lifecycle에서 더 신뢰도 높은 연결 성립 hook이 확인되면 그 근거를 코드/테스트에 남긴다.
