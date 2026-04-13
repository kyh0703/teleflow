# Start Label `Start`

## Goal
- builder 시작점의 사용자 가시 명칭을 `Start Node` 대신 `Start`로 일관되게 노출하고, 기존 scenario/runtime 계약은 그대로 유지한 채 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-13-v3-start-node-label-start.md`
- `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`

## Workspace
- Branch: feat/v3-start-node-label-start
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: builder 공용 start title, palette/node header, properties/i18n copy, validation/toast/test 기대값을 `Start` 기준으로 맞추고, 내부 `sipInstance` 계약은 유지한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/hooks/use-validation.ts`
  - 관련 frontend 테스트 파일
- Read Context:
  - `docs/v3/designs/2026-04-13-v3-start-node-label-start.md`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow 에서 palette, 시작 노드 title, properties, validation toast가 모두 Start로 보이는지 확인`
- Parallel-safe: no

## Notes
- 사용자 가시 copy만 바꾸고 persisted/runtime 타입 `sipInstance` 및 backend `StartNodes` 내부 이름은 유지한다.
