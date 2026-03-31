# Canvas Toolbar Hover Motion

## Goal
- `/flow` canvas 상단 툴바의 `Save`, `Run/Stop` 버튼 hover 반응을 조금 더 부드럽고 가까이 느껴지는 `Soft Pop` 모션으로 조정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v2/completed/builder-toolbar-run-button-outline.md`

## Workspace
- Branch: main
- Base: main
- Isolation: not used
- Created by: manual root-workspace implementation

## Task Graph
### Task T1
- Goal: `CanvasToolbar` 버튼 chrome에 미세한 lift/scale hover motion과 icon reaction을 추가하고 기존 동작을 유지한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - 실제 `/flow` canvas에서 hover 감도가 과하지 않은지 수동 확인
- Last verification summary:
  - `2026-03-31`: targeted Vitest와 `frontend` build를 fresh run으로 모두 통과했다.
- Evidence:
  - `2026-03-31`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx` -> `1 file`, `5 tests` passed
  - `2026-03-31`: `cd frontend && npm run build` -> `tsc` and `vite build` passed
- Open issues:
  - 실제 포인터 hover 체감은 아직 수동 확인 전이다.
  - build 시 번들 chunk size warning은 남아 있지만 이번 수정 범위와 직접 관련은 없다.
- Ready for finish: yes

## Notes
- 이번 slice는 `add-feature -> planning -> exec-plan -> git-worktree` 정식 흐름을 거치지 못했고, root `main` workspace에서 직접 구현됐다.
- closeout은 `plans/` 이동 없이 completed 문서만 남기는 최소 정리 방식으로 처리한다.
