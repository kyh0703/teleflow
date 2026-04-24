# Scenario Register Requires PBX Host

## Goal
- Register-enabled scenario start가 Settings에 설정된 단일 PBX endpoint를 놓쳐 `register requires PBX host`로 실패하지 않게 하고, PBX를 결정할 수 없는 경우에는 실행 전 validation에서 명확히 막는다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md
- docs/v3/designs/2026-04-06-v3-remove-local-sip-loopback-and-require-pbx-routing-for-outbound-calls.md
- docs/v3/designs/2026-04-17-v3-start-sip-panel-dn-pbx-copy-cleanup.md

## Workspace
- Branch: fix/v3-scenario-register-requires-pbx-host
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: SIP Instance 실행 snapshot에서 효과적인 PBX 설정을 안정적으로 해석하고, 단일 Settings PBX가 있을 때 기본값으로 적용한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts
  - frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx
- Read Context:
  - frontend/src/features/settings/store/app-settings-store.ts
  - frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx
  - docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx
- Parallel-safe: no

### Task T2
- Goal: PBX를 결정할 수 없는 register/outbound scenario를 backend 실행 전에 validation error로 막고 copy를 테스트로 고정한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/lib/validation.ts
  - frontend/src/features/scenario/builder/lib/validation.test.ts
- Read Context:
  - frontend/src/features/scenario/builder/hooks/use-validation.ts
  - frontend/src/features/scenario/builder/types/scenario.ts
  - docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts
- Parallel-safe: no

### Task T3
- Goal: 변경된 frontend contract와 backend register/PBX requirement를 함께 검증하고 regression risk를 정리한다.
- Depends on:
  - T1
  - T2
- Write Scope:
  - docs/v3/plans/scenario-register-requires-pbx-host.md
- Read Context:
  - internal/engine/graph.go
  - internal/engine/instance_manager.go
  - internal/engine/register_test.go
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx src/features/scenario/builder/lib/validation.test.ts
  - cd frontend && npm run build
  - go test ./internal/engine -run "TestParseScenario|TestBuildRegister|TestResolveOutboundNumber" -count=1
- Parallel-safe: no

## Notes
- Backend의 `register requires PBX host` requirement는 의도된 v3 계약이므로 완화하지 않는다.
- 이 버그의 핵심은 Settings PBX와 Start/SIP Instance 실행 payload 사이의 frontend handoff다.
- Implementation note:
  - 단일 Settings PBX endpoint가 있으면 Start/SIP Instance 노드의 effective PBX로 snapshot한다.
  - `register` 필드가 누락된 legacy payload는 backend와 동일하게 enabled로 해석한다.
  - PBX를 결정할 수 없는 register/outbound 흐름은 frontend validation에서 `Start requires PBX setting`으로 막는다.
- Verification:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/canvas.test.tsx src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx src/layouts/app-sidebar-guard.test.tsx`
  - `cd frontend && npm run build`
  - `go test ./internal/engine -run "TestParseScenario|TestBuildRegister|TestResolveOutboundNumber" -count=1`
  - `git diff --check`
