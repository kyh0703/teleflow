# Builder Event Node Properties Removal

## Goal
- `TIMEOUT`만 inline 편집을 유지하고, 나머지 event node는 properties panel 없이 대기형 UI로 정리한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-builder-event-node-properties-removal.md`
- `docs/v2/designs/2026-03-30-v2-builder-inline-timeout-event.md`
- `docs/v2/designs/2026-03-31-v2-builder-inline-incoming-input.md`

## Workspace
- Branch: feat/v2-builder-event-node-properties-removal
- Base: main
- Isolation: required
- Created by: manual follow-up after root implementation

## Task Graph
### Task T1
- Goal: event properties panel을 제거하고 `TIMEOUT`만 inline editor로 남긴다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties-panel.tsx`
  - `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `frontend/src/features/scenario/builder/lib/command-number.test.ts`
  - `docs/v2/designs/2026-03-31-v2-builder-event-node-properties-removal.md`
- Read Context:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 구현은 root workspace에서 먼저 완료했고, 이 plan은 PR 정리를 위해 사후 기록한다.
