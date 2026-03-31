# Flow Console Resize Handle Width

## Goal
- 하단 console resize handle indicator가 vertical panel group에서 전체 폭을 사용하는 수평선으로 보이게 수정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v2/designs/2026-03-31-v2-flow-console-resize-handle-width.md`

## Workspace
- Branch: main
- Base: main
- Isolation: not used
- Created by: manual root-workspace implementation

## Task Graph
### Task T1
- Goal: 공용 `ResizableHandle`의 orientation-dependent indicator 스타일을 바로잡고 회귀 테스트를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/components/ui/resizable.tsx`
  - `frontend/src/components/ui/resizable.test.tsx`
  - `docs/v2/designs/2026-03-31-v2-flow-console-resize-handle-width.md`
- Read Context:
  - `frontend/src/layouts/flow-console-panel.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - 실제 `/flow`에서 console footer resize handle이 전체 폭 수평선으로 보이는지 수동 확인
- Last verification summary:
  - `2026-03-31`: targeted Vitest와 `frontend` build를 모두 fresh run으로 통과했다.
- Evidence:
  - `2026-03-31`: `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx` -> `1 file`, `2 tests` passed
  - `2026-03-31`: `cd frontend && npm run build` -> `tsc` and `vite build` passed
- Open issues:
  - optional manual `/flow` footer 확인은 아직 실행하지 않았다.
- Ready for finish: yes

## Notes
- 이번 slice는 새 worktree를 만들지 않고 root `main` workspace에서 직접 구현했다.
- `ResizableHandle` indicator가 부모 separator의 orientation을 읽도록 `group-aria-*` variant로 수정했다.
