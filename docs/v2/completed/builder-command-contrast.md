# Builder Command Contrast

## Goal
- scenario builder의 command category가 palette와 canvas에서 더 분명하게 보이도록 대비를 올리고 tone 연결을 복구한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-builder-command-contrast.md`
- `docs/v2/designs/2026-03-30-v2-builder-node-category-colors.md`

## Workspace
- Branch: feat/v2-builder-command-contrast
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Baseline
- Command: `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Expected: clean baseline in the isolated worktree

## Tasks
### Task 1: Restore command tone hookup and raise command contrast
- Goal: command palette/item accent와 canvas command node accent를 같은 high-contrast command tone으로 맞춘다.
- Files: `frontend/src/features/scenario/builder/lib/node-category-theme.ts`, `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`, `frontend/src/features/scenario/builder/components/node-palette.test.tsx`, `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`, `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Verification: targeted Vitest + `frontend` build
- [x] Step 1
  - command theme 토큰을 더 또렷한 violet 대비로 조정한다.
- [x] Step 2
  - `CommandNode`에 `tone="command"`를 연결해 canvas accent를 복구한다.
- [x] Step 3
  - 관련 tests를 갱신해 palette 대비와 command tone 연결을 고정한다.

### Task 1 Result

- command palette title/item과 node shell/icon이 더 진한 violet token을 사용하도록 `node-category-theme.ts`를 조정했다.
- `CommandNode`가 다시 `tone="command"`를 전달해 canvas command node가 palette와 같은 category accent를 사용한다.
- `node-palette.test.tsx`, `node-shell.test.tsx`, `command-node.test.tsx`로 contrast 토큰과 command tone 연결을 고정했다.

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - builder canvas에서 palette command item과 command node accent 수동 확인
- Last verification summary:
  - `2026-03-30`: baseline targeted Vitest는 `CommandNode`의 missing `tone="command"` 때문에 실패했고, 수정 후 같은 test 범위와 `frontend` build가 모두 통과했다.
- Evidence:
  - `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx` -> baseline failed with `expected undefined to be 'command'`
  - `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx` -> `3 files`, `11 tests` passed
  - `2026-03-30`: `cd frontend && npm run build` -> `tsc`, `vite build` passed
- Open issues:
  - Optional manual builder canvas 확인은 아직 하지 않았다.
- Ready for finish: yes

## Closeout
- `2026-03-30`: PR `#17`이 `main`에 merge된 상태를 확인했다.
- `2026-03-30`: closeout worktree `D:/Project/sipflow/.worktrees/closeout-v2-builder-command-contrast`에서 post-merge health check를 다시 실행했다.
- `2026-03-30`: `cd frontend && npm ci`
- `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- `2026-03-30`: `cd frontend && npm run build`
- `2026-03-30`: local worktree `D:/Project/sipflow/.worktrees/feat-v2-builder-command-contrast`와 branch `feat/v2-builder-command-contrast`를 정리했다.

## Notes
- `builder-node-category-colors` 후속 patch다. command category만 조정한다.
