# Builder MakeCall Inline Input

## Goal

- `MakeCall` 번호 편집을 properties panel에서 제거하고 노드 카드 내부 inline input으로 옮긴다.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-builder-makecall-inline-input.md`
- `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
- `https://reactflow.dev/examples/interaction/computing-flows`

## Workspace

- Branch: feat/v2-builder-makecall-inline-input
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Baseline

- Command: `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts`
- Expected: `MakeCall` 관련 기존 properties-panel/number helper 테스트가 clean baseline으로 통과한다.

## Tasks

### Task 1: Hide MakeCall from the properties sidebar

- Goal: `MakeCall` 선택 시 properties sidebar가 열리지 않도록 panel gating을 조정한다.
- Files: `frontend/src/features/scenario/builder/lib/command-number.ts`, `frontend/src/features/scenario/builder/lib/command-number.test.ts`, `frontend/src/features/scenario/builder/components/properties-panel.tsx`, `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`, `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
- Verification: `MakeCall`만 sidebar에서 빠지고 다른 editable command는 유지된다.
- [x] Step 1

### Task 2: Render inline input inside the MakeCall node

- Goal: `CommandNode`에서 `MakeCall`일 때 React Flow input-style 편집 UI를 렌더한다.
- Files: `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`, `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Verification: inline input은 `nodrag` 상태에서 번호를 수정하고 기존 normalization 경로를 재사용한다.
- [x] Step 1

### Task 3: Trim MakeCall-only properties code and record verification

- Goal: `CommandProperties`에서 더 이상 쓰지 않는 `MakeCall` 경로를 정리하고 검증 결과를 문서에 남긴다.
- Files: `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`, `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`, `docs/v2/plans/builder-makecall-inline-input.md`
- Verification: `BlindTransfer` 등 나머지 command properties는 유지되고 targeted tests/build evidence가 plan에 기록된다.
- [x] Step 1

## Verification

- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - manual `/flow` canvas smoke check for inline node editing
- Last verification summary:
  - `2026-03-30`: worktree `frontend` 의존성 설치 후 baseline Vitest `3` files, `10` tests passed.
  - `2026-03-30`: targeted Vitest `4` files, `14` tests passed.
  - `2026-03-30`: `npm run build` passed.
- Evidence:
  - `cd frontend && npm install`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
- Open issues:
  - manual `/flow` canvas smoke check는 미실시
- Ready for finish: yes

## Notes

- `MakeCall`은 target handle 규칙을 유지한다. 이번 변경은 properties 위치와 node body UI만 바꾼다.
- inline input은 기존 `number` 저장 계약을 유지해야 하며 legacy target fields clearing을 우회하면 안 된다.
- fresh worktree baseline은 `frontend/node_modules`가 없어 먼저 `npm install`이 필요했다.

## Closeout

- `2026-03-30`: PR `#11`이 `main`에 merge된 상태를 확인했다.
- `2026-03-30`: root `main`에서 post-merge health check를 다시 실행했다.
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
- `2026-03-30`: local worktree `D:/Project/sipflow/.worktrees/feat/v2-builder-makecall-inline-input`와 branch `feat/v2-builder-makecall-inline-input`를 정리했다.
