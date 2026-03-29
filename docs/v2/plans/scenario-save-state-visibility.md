---
plan: scenario-save-state-visibility
revision: 1
status: verified
branch: feat/v2-scenario-save-state-visibility
created_at: 2026-03-29T20:08:00+09:00
pr_number: 6
pr_url: https://github.com/kyh0703/sipflow/pull/6
published_at: 2026-03-29T20:15:23+09:00
---

# Scenario Save State Visibility

## Goal

현재 시나리오 저장 상태를 플로우 툴바와 좌측 시나리오 트리에서 동시에 식별할 수 있게 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v2/designs/2026-03-29-v2-scenario-save-state-visibility.md

## Success Criteria
- 현재 라우트 시나리오의 저장 상태가 저장 버튼 시각 상태에 반영된다.
- 시나리오 트리가 세션 범위에서 시나리오 ID별 저장 상태를 표시한다.
- dirty guard와 저장 동작이 기존처럼 유지된다.
- 관련 테스트가 갱신되어 회귀를 막는다.

## Workspace
- Isolation: required
- Branch: feat/v2-scenario-save-state-visibility
- Created by: exec-plan via git-worktree

## Code Mutation
- yes

## Baseline Command
- `cd frontend && npm ci && npm run build`

## Cleanup Policy
- finishing-plan cleans local branch/worktree after PR merge / cancel-plan cleans local branch/worktree and deletes the plan on permanent PR rejection

## Planned Files
- Create:
  - none
- Modify:
  - `frontend/src/features/scenario/store/scenario-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - related test files
- Read:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
- Test:
  - `npx vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
  - `npm run build`
- Docs to update:
  - `docs/v2/designs/2026-03-29-v2-scenario-save-state-visibility.md`
  - `docs/v2/plans/scenario-save-state-visibility.md`

## Task 1: Expand save-state model
**Status:** completed
**Entry criteria:**
- plan is accepted for execution
**Exit criteria:**
- scenario store can read/write save status by scenario ID
- current route selectors still expose dirty/save state for guards and builder
**Verification:**
- targeted store-driven component tests pass

- [ ] Extend store actions and selectors for per-scenario save status
  - Files:
    - `frontend/src/features/scenario/store/scenario-store.ts`
  - Run:
    - `npx vitest run src/features/scenario/components/scenario-tree.test.tsx`
  - Expected:
    - tree and guard mocks keep working with the new selectors
  - Commit intent:
    - represent save status by scenario ID without moving route ownership into the store
  - Verification result:
    - `npx vitest run src/features/scenario/store/scenario-store.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
  - Review notes:

## Task 2: Surface status in toolbar and tree
**Status:** completed
**Entry criteria:**
- per-scenario save status is available to UI components
**Exit criteria:**
- toolbar and tree render saved/modified/saving state consistently
- tests cover the new visual states
**Verification:**
- targeted Vitest suite and build succeed

- [ ] Wire save status visuals into toolbar and tree
  - Files:
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
    - `frontend/src/features/scenario/components/scenario-tree.tsx`
    - related tests
  - Run:
    - `npx vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
    - `npm run build`
  - Expected:
    - saved/modified/saving colors and state hints render correctly
  - Commit intent:
    - make save state visible where users choose and switch scenarios
  - Verification result:
    - `npx vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
    - `npm run build`
  - Review notes:

## Execution Progress Summary
- Completed tasks:
  - scenario store now tracks dirty/save status by scenario ID
  - toolbar save button reflects saved, modified, and saving states
  - scenario tree shows per-scenario save-state indicators
  - sidebar discard path resets the current scenario session state before leaving flow
- In-progress tasks:
  - none
- Open blockers:
  - `npm ci` still fails because the existing `frontend/package-lock.json` is out of sync with `package.json`

**Ready for verify:** yes

## Verify Entry Criteria
- targeted tests pass
- build passes
- docs reflect executed scope

## Handoff to Verify
- Verification evidence:
  - `npx vitest run src/features/scenario/store/scenario-store.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - `npm run build`
- Commit candidates:
  - `feat: surface scenario save state in toolbar and tree`
- Docs updated:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v2/designs/2026-03-29-v2-scenario-save-state-visibility.md`
  - `docs/v2/plans/scenario-save-state-visibility.md`
- Open review questions:
  - whether the lockfile drift should be corrected in a separate dependency hygiene change

**Ready for finalize:** yes

## Finalize Entry Criteria
- verify handoff is complete

## Handoff to Finalize
- Review summary:
  - save status is now visible in the toolbar and scenario tree with per-scenario state tracking
- Commit list:
  - `2a19a37 Make scenario save state visible where users edit and switch flows`
- Docs updated:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v2/designs/2026-03-29-v2-scenario-save-state-visibility.md`
  - `docs/v2/plans/scenario-save-state-visibility.md`
- Follow-up candidates:
  - sync `frontend/package-lock.json` with `package.json` so `npm ci` works again
