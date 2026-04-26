# Start Node PBX Required Validation

## Goal
- Start node에 PBX 설정이 있는데도 `Start requires PBX setting` validation error가 뜨는 false negative를 제거한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-22-v3-start-node-pbx-required-validation.md
- docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md
- docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md

## Workspace
- Branch: fix/v3-start-node-pbx-required-validation
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: PBX required validation이 selected Settings PBX와 saved PBX snapshot을 모두 유효한 Start node PBX 설정으로 인정하도록 regression test를 추가한다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/scenario/builder/lib/validation.test.ts
- Read Context:
  - frontend/src/features/scenario/builder/lib/validation.ts
  - docs/v3/designs/2026-04-22-v3-start-node-pbx-required-validation.md
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts
- Parallel-safe: no

### Task T2
- Goal: `validatePbxRequirements`의 effective PBX 판정을 실행 snapshot 계약과 맞춰 false negative를 제거한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/scenario/builder/lib/validation.ts
- Read Context:
  - frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts
  - frontend/src/features/settings/store/app-settings-store.ts
  - docs/v3/designs/2026-04-22-v3-start-node-pbx-required-validation.md
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts
- Parallel-safe: no

### Task T3
- Goal: validation change가 save/run snapshot contract와 충돌하지 않는지 검증한다.
- Depends on:
  - T2
- Write Scope:
  - docs/v3/plans/start-node-pbx-required-validation.md
- Read Context:
  - frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx
  - frontend/src/features/scenario/builder/lib/validation.test.ts
  - frontend/src/features/scenario/components/scenario-tree.test.tsx
- Checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx src/features/scenario/builder/lib/validation.test.ts
  - cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx src/features/scenario/components/scenario-tree.test.tsx
  - cd frontend && npm run build
  - git diff --check
- Parallel-safe: no

## Notes
- Backend `register requires PBX host`는 의도된 방어선이므로 완화하지 않는다.
- Multiple PBX settings에서 선택 없이 자동 통과시키지 않는다.
- 저장된 snapshot `pbxHost`가 있으면 Settings id가 stale이어도 현재 실행 payload가 PBX host를 가진 상태로 판단한다.
