# Flow Run Status Subscription

## Goal
- `/flow` 화면에서 캔버스 실행 버튼과 시나리오 목록이 같은 execution store 상태를 보도록 실행 이벤트 구독 경계를 정리한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v2/designs/2026-03-31-v2-flow-run-status-subscription.md`

## Workspace
- Branch: main
- Base: main
- Isolation: not used
- Created by: manual root-workspace implementation

## Task Graph
### Task T1
- Goal: 실행 이벤트 구독 책임을 `ScenarioBuilder`로 올려 현재 `/flow` 화면 전체가 공통 실행 상태를 구독하게 만든다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - 실제 `/flow` 화면에서 run/stop 토글과 시나리오 목록 아이콘 상태가 함께 갱신되는지 수동 확인
- Last verification summary:
  - `2026-03-31`: targeted Vitest와 `frontend` build를 fresh run으로 모두 통과했다.
- Evidence:
  - `2026-03-31`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/canvas.test.tsx` -> `2 files`, `10 tests` passed
  - `2026-03-31`: `cd frontend && npm run build` -> `tsc` and `vite build` passed
- Open issues:
  - 사용자가 본 실제 토스트 문구나 런타임 에러 캡처는 아직 없다.
  - build 시 번들 chunk size warning은 남아 있지만 이번 수정 범위와 직접 관련은 없다.
- Ready for finish: yes

## Notes
- 이번 slice는 `add-feature -> planning -> exec-plan -> git-worktree` 정식 흐름을 끝까지 밟지 못했고, root `main` workspace에서 직접 구현됐다.
- 문서 closeout은 `plans/flow-run-status-subscription.md` 대신 이 completed 문서로 남긴다.
