# Builder Node Category Colors

## Goal
- scenario builder의 `SIP Instance`, `Command`, `Event` 노드가 왼쪽 palette와 같은 카테고리 색상 계열을 사용하도록 맞춘다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-builder-node-category-colors.md`

## Workspace
- Branch: feat/v2-builder-node-category-colors
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Baseline
- Command: `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Expected: clean baseline in the isolated worktree

## Tasks
### Task 1: Share palette category tones with rendered nodes
- Goal: palette와 node shell이 같은 카테고리 색상 토큰을 사용하게 만든다.
- Files: `frontend/src/features/scenario/builder/components/node-palette.tsx`, `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`, `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`, `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`, `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
- Verification: targeted Vitest + `frontend` build
- [x] Step 1
  - category 색상 토큰을 공용화한다.
- [x] Step 2
  - `NodeShell`에 tone prop을 연결하고 SIP/Command/Event 노드에서 각각 지정한다.
- [x] Step 3
  - 관련 테스트를 갱신해 카테고리 tone 연결을 고정한다.

### Task 1 Result

- `node-category-theme.ts`를 추가해 palette와 노드가 같은 sky/violet/amber 토큰을 공유하게 했다.
- `NodeShell`이 category tone에 따라 카드 배경, divider, 아이콘 accent를 적용하도록 바뀌었다.
- `SipInstanceNode`, `CommandNode`, `EventNode`가 각각 자신의 tone을 명시해 캔버스에서 카테고리 색이 구분된다.
- `node-shell.test.tsx`, `command-node.test.tsx`를 갱신해 tone 적용과 command node 연결을 고정했다.

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - builder canvas에서 세 노드 타입의 accent 색상 수동 확인
- Last verification summary:
  - `2026-03-30`: isolated worktree baseline test와 현재 워크스페이스 targeted Vitest, `frontend` build를 모두 통과했다.
- Evidence:
  - `2026-03-30`: `cd .worktrees/feat-v2-builder-node-category-colors/frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx` -> `3 files`, `6 tests` passed
  - `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx` -> `3 files`, `7 tests` passed
  - `2026-03-30`: `cd frontend && npm run build` -> `tsc`, `vite build` passed
- Open issues:
  - Optional manual canvas 확인은 아직 하지 않았다.
- Ready for finish: yes

## Notes
- palette에서 이미 쓰는 sky/violet/amber 계열을 source of truth로 재사용한다.
