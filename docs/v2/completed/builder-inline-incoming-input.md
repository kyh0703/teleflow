# Builder Inline Incoming Input

## Goal
- `INCOMING` 이벤트를 properties panel 없이 노드 카드 안에서 직접 번호를 편집하는 UX로 전환하고, 기존 `TIMEOUT` 인라인 입력 동작을 유지한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-builder-inline-incoming-input.md`
- `docs/v2/designs/2026-03-30-v2-builder-inline-timeout-event.md`

## Workspace
- Branch: feat/v2-builder-inline-incoming-input
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `INCOMING`을 inline event editor로 전환하고 관련 validation/panel regression을 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `frontend/src/features/scenario/builder/lib/command-number.test.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
- Read Context:
  - `docs/v2/designs/2026-03-31-v2-builder-inline-incoming-input.md`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/instance-assignment.test.ts`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Closeout
- `2026-03-31`: PR `#23`이 `main`에 merge된 상태를 확인했다.
- `2026-03-31`: closeout worktree `D:/Project/sipflow/.worktrees/closeout-v2-builder-inline-incoming-input`에서 post-merge health check를 다시 실행했다.
- `2026-03-31`: `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/instance-assignment.test.ts`
- `2026-03-31`: `cd frontend && npm run build`
- `2026-03-31`: local worktree `D:/Project/sipflow/.worktrees/feat-v2-builder-inline-incoming-input`와 branch `feat/v2-builder-inline-incoming-input`를 정리했다.

## Notes
- `TIMEOUT` 인라인 입력은 이미 구현되어 있으므로 이번 plan에서는 유지와 회귀 확인만 다룬다.
- `2026-03-31`: `python C:\Users\kyh0703\.codex\skills\exec-plan\scripts\exec_workflow.py builder-inline-incoming-input --root D:\Project\sipflow\.worktrees\feat-v2-builder-inline-incoming-input` -> blocker 없음, wave 1개 확인.
- `2026-03-31`: `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/instance-assignment.test.ts` -> 6 files, 35 tests passed.
- `2026-03-31`: `cd frontend && npm run build` passed.
