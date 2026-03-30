# Builder Toolbar Run Button Outline

## Goal
- 플로우 툴바의 `Run` 버튼을 save 버튼과 어울리는 outline 계열로 조정하고, 기존 실행/저장 동작은 유지한 채 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-builder-toolbar-run-button-outline.md`

## Workspace
- Branch: feat/v2-builder-toolbar-run-button-outline
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Baseline
- Command: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx`
- Expected: isolated worktree에서 현재 toolbar test가 먼저 통과한다.

## Tasks
### Task 1: Restyle the toolbar run button
- Goal: `Run` 버튼의 검은 채움 스타일을 제거하고 저장 버튼과 어울리는 neutral outline 스타일로 맞춘다.
- Files: `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`, `frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx`
- Verification: targeted Vitest + `frontend` build
- [x] Step 1
  - save/run 버튼이 공유하는 toolbar chrome 클래스를 만들고 outline shell을 맞췄다.
- [x] Step 2
  - `Run` 버튼을 filled variant에서 `ghost` + border 스타일로 바꾸고, 실행 중 상태는 subtle tone 차이만 남겼다.
- [x] Step 3
  - `Run` 버튼이 더 이상 dark filled button이 아님을 검증하는 테스트를 추가했다.

### Task 1 Result
- `Run` 버튼은 검은색 채움 대신 반투명 배경과 border를 가진 outline 계열 버튼이 되었다.
- `Save` 버튼도 같은 chrome shell을 공유하지만, 저장 상태 색상 의미는 그대로 유지한다.
- 접근성 label, disabled 규칙, run/stop 전환 동작은 변경하지 않았다.

## Verification
- Required checks:
  - cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx
  - cd frontend && npm run build
- Optional checks:
  - 실제 `/flow` canvas에서 save/run 버튼 시각 균형 수동 확인
- Last verification summary:
  - `2026-03-30`: isolated worktree에서 toolbar 스타일 변경 후 targeted Vitest와 `frontend` build를 모두 통과했다.
- Evidence:
  - `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx` -> `1 file`, `4 tests` passed
  - `2026-03-30`: `cd frontend && npm run build` -> `tsc` and `vite build` passed
- Open issues:
  - Optional manual `/flow` canvas 확인은 아직 실행하지 않았다.
- Ready for finish: yes

## Notes
- 저장 버튼의 상태 색상은 기존 UX 의미가 있으므로 이번 slice에서는 유지한다.
