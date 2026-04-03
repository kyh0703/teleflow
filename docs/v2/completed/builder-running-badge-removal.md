# Builder Running Badge Removal

## Goal
- `/flow` builder node의 실행 중 시각 표현에서 중복되는 `Running` badge를 제거하고, 노란 테두리/ring 강조만 남기는 최소 vertical slice를 구현한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-02-v2-builder-running-badge-removal.md`
- `docs/v2/designs/2026-04-01-v2-flow-run-node-status-reset.md`

## Workspace
- Branch: feat/v2-builder-running-badge-removal
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: `NodeShell`에서 running badge를 제거하고 관련 테스트를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow/:id`에서 running node가 노란 강조만 보이고 header badge는 사라졌는지 확인`
- Parallel-safe: no

## Notes
- root workspace에서는 문서 handoff까지만 만들고, 실제 코드 수정은 linked worktree에서만 진행한다.
