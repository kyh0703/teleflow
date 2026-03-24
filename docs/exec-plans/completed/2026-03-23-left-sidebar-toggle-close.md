# Left Sidebar Toggle Close Plan

**Goal**
왼쪽 아이콘 사이드바에서 현재 열려 있는 패널 아이콘을 한 번 더 누르면 active 상태를 해제하고, 좌측 패널 자체가 닫히도록 만든다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `frontend/src/layouts/app-sidebar.tsx`
- `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
- `frontend/src/routes/flow.index.tsx`

**Milestone Scope**
- In:
  - `/flow`를 좌측 패널 닫힘 상태로 사용
  - active 아이콘 재클릭 시 `/flow`로 이동
  - scenario builder 좌측 패널 collapse 지원
  - 관련 sidebar/builder 테스트 및 frontend build 검증
- Out:
  - 우측 properties 패널 토글 동작 변경
  - console 패널 동작 변경
  - 사이드바 전체 리디자인

**Success Criteria**
- `/flow/scenario`에서 Tree 아이콘을 다시 누르면 좌측 패널이 닫힌다.
- `/flow/palette`에서 Components 아이콘을 다시 누르면 좌측 패널이 닫힌다.
- `/flow` 상태에서는 좌측 패널 콘텐츠가 렌더링되지 않는다.
- 테스트와 frontend build가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-23-left-sidebar-toggle-close.md`
- Modify:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Test:
  - `.\\node_modules\\.bin\\vitest.cmd run src/layouts/app-sidebar-guard.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `npm.cmd --prefix frontend run build`

## Task 1: Toggle Active Sidebar Item Closed
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- 현재 `/flow` index는 scenario route로 redirect한다.
**Exit criteria:**
- active flow nav item re-click closes the left panel via `/flow`.

- [x] Add a closed sidebar state route and make active nav clicks toggle to it.
  - Files:
    - `frontend/src/layouts/app-sidebar.tsx`
    - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
    - `frontend/src/routes/flow.index.tsx`
    - `frontend/src/layouts/app-sidebar-guard.test.tsx`
    - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - Run:
    - `.\\node_modules\\.bin\\vitest.cmd run src/layouts/app-sidebar-guard.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
    - `npm.cmd --prefix frontend run build`
  - Expected:
    - Re-clicking the active sidebar icon closes the left panel instead of no-op.
  - Verification result:
    - 완료. `/flow`를 좌측 패널 닫힘 상태 route로 사용하도록 맞췄고, active sidebar icon 재클릭 시 해당 route로 이동하면서 좌측 `ResizablePanel`과 handle이 함께 제거된다. finish 단계에서 `vitest` 2개 파일 6개 테스트와 frontend build를 다시 실행해 현재 상태도 재검증했다.
  - Commit plan:
    - Code commit draft: `feat: (step 1) toggle active flow sidebar item closed`
    - Docs commit draft: `docs: (step 1) record left sidebar toggle-close verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Integration
- direct execution only
- `/flow` becomes the source of truth for "left panel closed"

## Execution Progress Summary
- Completed tasks:
  - Task 1: Toggle Active Sidebar Item Closed
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for finish:** yes

## Finish Entry Criteria
- active flow nav items can toggle closed
- `/flow` renders with the left content panel collapsed
- required tests/build have been executed and recorded

## Handoff to Finish
- Verification evidence:
  - `./node_modules/.bin/vitest run src/layouts/app-sidebar-guard.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx` -> `Test Files 2 passed`, `Tests 6 passed`
  - `npm.cmd --prefix frontend run build` -> `tsc && vite build`, `✓ built in 3.88s`
- Commit list:
  - none in this session
- Docs updated:
  - `docs/exec-plans/active/2026-03-23-left-sidebar-toggle-close.md`
- Follow-up candidates:
  - allow restoring the last-opened panel when users press a keyboard shortcut

## Notes
- Initial collapse-only approach hid the resizer chrome but left the sidebar panel in the layout tree.
- Final fix removes the left `ResizablePanel` and its adjacent `ResizableHandle` entirely when `activePanel` is `null`, so `/flow` no longer reserves left-panel width.
