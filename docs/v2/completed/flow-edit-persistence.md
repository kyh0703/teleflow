---
plan: flow-edit-persistence
revision: 1
status: verified
branch: fix/v2-flow-edit-persistence
created_at: 2026-03-29T22:56:00+09:00
pr_number: 9
pr_url: https://github.com/kyh0703/sipflow/pull/9
published_at: 2026-03-29T23:57:22+09:00
---

# Flow Edit Persistence

## Goal

- node property edit를 포함한 dirty flow 변경이 scenario/route 전환 중 유실되지 않게 만든다.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-29-v2-flow-edit-persistence.md`

## Success Criteria

- `ScenarioTree`에서 scenario 전환이나 새 scenario 생성 전에 dirty flow가 먼저 저장된다.
- `AppSidebar`에서 settings/flow route 이동 전에 dirty flow가 먼저 저장된다.
- dirty flow를 버리기 위해 현재 session을 선제 reset하는 경로가 제거된다.
- 저장 실패 시 navigation은 중단되고 오류가 노출된다.
- 관련 Vitest와 `frontend` build가 통과한다.

## Workspace

- Isolation: required
- Branch: fix/v2-flow-edit-persistence
- Base: main
- Created by: exec-plan via git-worktree

## Code Mutation

- yes

## Baseline Command

- `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/flow-layout.test.tsx src/layouts/app-sidebar-guard.test.tsx`

## Cleanup Policy

- finishing-plan cleans local branch/worktree after PR merge / cancel-plan cleans local branch/worktree and deletes the plan on permanent PR rejection

## Planned Files

- Create:
  - `frontend/src/features/scenario/hooks/use-persist-flow-session.ts`
  - `docs/v2/designs/2026-03-29-v2-flow-edit-persistence.md`
  - `docs/v2/plans/flow-edit-persistence.md`
- Modify:
  - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - `docs/v2/plans/flow-edit-persistence.md`
- Read:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
  - `docs/v2/designs/2026-03-29-v2-flow-edit-persistence.md`
- Test:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-sidebar.test.tsx src/layouts/flow-layout.test.tsx`
  - `cd frontend && npm run build`
- Docs to update:
  - `docs/v2/plans/flow-edit-persistence.md`

## Task 1: Persist dirty flow state before internal navigation
**Status:** done
**Entry criteria:**
- 내부 이동 경로가 dirty session을 먼저 reset하거나 저장 없이 새 scenario를 생성할 수 있다.
**Exit criteria:**
- dirty session은 scenario 전환, 새 scenario 생성, settings 이동 전에 저장된다.
**Verification:**
- scenario tree와 sidebar guard tests가 저장 우선 흐름을 검증한다.

- [x] Step 1
  - Files:
    - `frontend/src/features/scenario/hooks/use-persist-flow-session.ts`
    - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
    - `frontend/src/features/scenario/components/scenario-tree.tsx`
    - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
    - `frontend/src/layouts/app-sidebar.tsx`
    - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - Run:
    - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-sidebar.test.tsx src/layouts/flow-layout.test.tsx`
  - Expected:
    - dirty flow는 저장 후 이동하고, save 실패 시 이동이 중단된다.
  - Commit intent:
    - 내부 navigation이 autosave debounce보다 먼저 dirty state를 버리지 않게 만든다.
  - Verification result:
    - `2026-03-29`: `use-persist-flow-session.ts`를 추가해 dirty scenario가 있을 때 `saveNow`를 먼저 호출하는 공통 경로를 만들었다.
    - `2026-03-29`: `ScenarioTree`는 scenario 전환과 새 scenario 생성 전에 저장을 시도하고, save 실패 시 이동/생성을 중단하도록 바뀌었다.
    - `2026-03-29`: `AppSidebar`는 settings/flow route 이동 전에 저장을 시도하고, 기존의 선제 `resetScenarioSession` 경로를 제거했다.
    - `2026-03-29`: `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-sidebar.test.tsx src/layouts/flow-layout.test.tsx` 통과. `4` files, `17` tests passed.
  - Review notes:
    - flow editor provider 바깥에서도 안전하게 사용할 수 있는 접근 경로가 필요하다.

## Task 2: Reconfirm frontend build path
**Status:** done
**Entry criteria:**
- navigation/save 경로 수정이 완료됐다.
**Exit criteria:**
- build가 통과하고 plan에 evidence가 기록된다.
**Verification:**
- `frontend` build가 통과한다.

- [x] Step 1
  - Files:
    - `docs/v2/plans/flow-edit-persistence.md`
  - Run:
    - `cd frontend && npm run build`
  - Expected:
    - frontend build가 TypeScript 오류 없이 통과한다.
  - Commit intent:
    - 저장 경로 변경이 기존 frontend build를 깨지 않았음을 검증한다.
  - Verification result:
    - `2026-03-29`: `cd frontend && npm run build` 통과. `✓ built in 1.92s`.
  - Review notes:
    - lockfile drift는 필요할 때만 별도 slice로 다룬다.

## Execution Progress Summary

- Completed tasks:
  - Task 1: Persist dirty flow state before internal navigation
  - Task 2: Reconfirm frontend build path
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for verify:** yes

## Verification

- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-sidebar.test.tsx src/layouts/flow-layout.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - manual navigation check in Wails dev
- Last verification summary:
  - `2026-03-29`: dirty flow persistence changes implemented and targeted Vitest + frontend build passed in isolated worktree.
- Evidence:
  - `2026-03-29`: baseline `3` files, `13` tests passed in isolated worktree.
  - `2026-03-29`: `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-sidebar.test.tsx src/layouts/flow-layout.test.tsx` -> `4` files passed, `17` tests passed.
  - `2026-03-29`: `cd frontend && npm run build` -> `✓ built in 1.92s`.
  - `2026-03-30`: post-merge `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-sidebar.test.tsx src/layouts/flow-layout.test.tsx` -> `4` files passed, `18` tests passed.
  - `2026-03-30`: post-merge `cd frontend && npm run build` -> `✓ built in 1.80s`.
- Open issues:
  - 앱 종료/OS 강제 종료 시점의 pending autosave flush는 이번 범위 밖이다.
- Ready for finish: yes
