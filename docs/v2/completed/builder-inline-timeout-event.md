# Builder Inline Timeout Event

## Goal
- 기존 `TIMEOUT` 이벤트를 properties sidebar 대신 이벤트 노드 안 inline input으로 편집하게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-builder-inline-timeout-event.md`
- `docs/v2/designs/2026-03-30-v2-builder-makecall-inline-input.md`

## Workspace
- Branch: feat/v2-builder-inline-timeout-event
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Baseline
- Command: `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Expected: 관련 builder layout/node baseline tests가 isolated worktree에서 통과한다.

## Tasks
### Task 1: Hide TIMEOUT from the properties sidebar
- Goal: `TIMEOUT` 이벤트 선택 시 properties sidebar와 event form이 열리지 않도록 panel gating을 조정한다.
- Files: `frontend/src/features/scenario/builder/lib/command-number.ts`, `frontend/src/features/scenario/builder/components/properties-panel.tsx`, `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`, `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Verification: `TIMEOUT` 이벤트는 sidebar를 열지 않고, 다른 editable event는 기존처럼 유지된다.
- [x] Step 1

### Task 2: Render inline timeout input inside the event node
- Goal: `EventNode`에서 `TIMEOUT` 전용 millisecond input을 직접 렌더링한다.
- Files: `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`, `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
- Verification: inline input에서 값을 바꾸면 `timeout` 필드가 갱신되고 summary 대신 입력 UI가 보인다.
- [x] Step 1

### Task 3: Remove obsolete TIMEOUT properties UI and record evidence
- Goal: 더 이상 쓰지 않는 `TIMEOUT` sidebar form을 제거하고 검증 결과를 plan에 기록한다.
- Files: `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`, `docs/v2/plans/builder-inline-timeout-event.md`
- Verification: 다른 event properties는 계속 동작하고 targeted tests/build evidence가 문서에 남는다.
- [x] Step 1

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - manual `/flow` canvas smoke check for TIMEOUT inline editing
- Last verification summary:
  - `2026-03-30`: worktree `frontend` 의존성 설치 후 baseline Vitest `3` files, `9` tests passed.
  - `2026-03-30`: targeted Vitest `4` files, `19` tests passed.
  - `2026-03-30`: `npm run build` passed.
- Evidence:
  - `cd frontend && npm install`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `cd frontend && npm run build`
- Open issues:
  - manual `/flow` canvas smoke check는 아직 수행하지 않았다.
- Ready for finish: yes

## Closeout
- `2026-03-30`: PR `#13`이 `main`에 merge된 상태를 확인했다.
- `2026-03-30`: closeout worktree `D:/Project/sipflow/.worktrees/closeout-v2-builder-inline-timeout-event`에서 post-merge health check를 다시 실행했다.
- `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `2026-03-30`: `cd frontend && npm run build`
- `2026-03-30`: local worktree `D:/Project/sipflow/.worktrees/feat-v2-builder-inline-timeout-event`와 branch `feat/v2-builder-inline-timeout-event`를 정리했다.

## Notes
- 새 command를 추가하지 않고 기존 `TIMEOUT` event contract를 그대로 사용한다.
- fresh worktree baseline에는 `frontend/node_modules`가 없어 먼저 `npm install`이 필요했다.
