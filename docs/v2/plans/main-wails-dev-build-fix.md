---
plan: main-wails-dev-build-fix
revision: 1
status: verified
branch: feat/v2-main-wails-dev-build-fix
created_at: 2026-03-29T21:18:50+09:00
pr_number: 8
pr_url: https://github.com/kyh0703/sipflow/pull/8
published_at: 2026-03-29T21:30:29+09:00
---

# Main Wails Dev Build Fix

## Goal

- `main` 브랜치에서 `wails dev`가 frontend compile 단계에서 멈추는 회귀를 제거한다.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-29-v2-main-wails-dev-build-fix.md`
- `docs/v2/plans/builder-handle-simplification.md`

## Success Criteria

- `canvas-toolbar.tsx`가 현재 toolbar props와 import만 사용한다.
- toolbar 관련 테스트가 더 이상 제거된 `mode` / `onModeChange` API에 의존하지 않는다.
- `cd frontend && npm run build`가 통과한다.
- `wails dev`가 frontend compile 단계에서 TypeScript 에러 없이 진행된다.

## Workspace

- Isolation: required
- Branch: feat/v2-main-wails-dev-build-fix
- Created by: exec-plan via git-worktree

## Code Mutation

- yes

## Baseline Command

- `cd frontend && npm run build`

## Cleanup Policy

- publish-plan creates or updates the PR after verify-plan / finishing-plan cleans local branch/worktree after PR merge / cancel-plan cleans local branch/worktree and deletes the plan on permanent PR rejection

## Planned Files

- Create:
  - `docs/v2/designs/2026-03-29-v2-main-wails-dev-build-fix.md`
  - `docs/v2/plans/main-wails-dev-build-fix.md`
- Modify:
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - `docs/v2/plans/main-wails-dev-build-fix.md`
- Read:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `docs/v2/designs/2026-03-29-v2-main-wails-dev-build-fix.md`
- Test:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - `cd frontend && npm run build`
  - `wails dev`
- Docs to update:
  - `docs/v2/plans/main-wails-dev-build-fix.md`

## Task 1: Remove stale interaction-mode references from the toolbar path
**Status:** done
**Entry criteria:**
- `wails dev` fails during frontend compile with toolbar-related TypeScript errors.
**Exit criteria:**
- toolbar component/tests reflect the current single-interaction builder API.
**Verification:**
- targeted toolbar/keybinding tests and frontend build pass.

- [x] Step 1
  - Files:
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - Run:
    - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
    - `cd frontend && npm run build`
  - Expected:
    - 제거된 mode toggle 잔여 코드가 없어지고 toolbar compile/test 경로가 다시 통과한다.
  - Commit intent:
    - main branch startup를 막는 builder compile regression을 제거한다.
  - Verification result:
    - `2026-03-29`: `canvas-toolbar.tsx`에서 제거된 interaction mode import/button/state 참조를 정리했다.
    - `2026-03-29`: `canvas-toolbar.test.tsx`는 현재 toolbar props만 사용하도록 갱신했고 `use-key-binding.test.tsx` 설명도 단일 interaction 모델에 맞게 정리했다.
    - `2026-03-29`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx` 통과. `2` files, `5` tests passed.
    - `2026-03-29`: `cd frontend && npm run build` 통과. `✓ built in 1.86s`.
  - Review notes:
    - lockfile drift는 이번 slice에서 수정하지 않는다.

## Task 2: Reconfirm Wails startup path
**Status:** done
**Entry criteria:**
- frontend build가 통과한다.
**Exit criteria:**
- `wails dev`가 compile 단계에서 더 이상 실패하지 않는다.
**Verification:**
- `wails dev` 출력에서 frontend compile 성공을 확인한다.

- [x] Step 1
  - Files:
    - `docs/v2/plans/main-wails-dev-build-fix.md`
  - Run:
    - `wails dev`
  - Expected:
    - frontend compile TypeScript 에러 없이 dev startup이 진행된다.
  - Commit intent:
    - Wails dev startup 복구를 검증 가능한 실행 증거로 남긴다.
  - Verification result:
    - `2026-03-29`: `wails dev`가 `Generating bindings`, `Installing frontend dependencies`, `Compiling frontend`, `Compiling application`, `Packaging application` 단계를 모두 통과했다.
    - `2026-03-29`: Wails dev session은 `Serving assets from frontend DevServer URL` 과 browser dev URL `http://localhost:34115`까지 도달한 뒤 `Ctrl+C`로 정상 종료했다.
  - Review notes:
    - long-running dev session은 compile success 확인 후 종료한다.

## Execution Progress Summary

- Completed tasks:
  - Task 1: Remove stale interaction-mode references from the toolbar path
  - Task 2: Reconfirm Wails startup path
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for verify:** yes

## Verify Entry Criteria

- toolbar compile regression이 제거됐다.
- targeted tests와 frontend build가 통과했다.
- `wails dev` compile success evidence가 수집됐다.

## Handoff to Verify

- Verification evidence:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx` -> `2 passed`, `5 tests passed`
  - `cd frontend && npm run build` -> `✓ built in 1.86s`
  - `wails dev` -> frontend compile/application packaging completed, assets served from frontend dev server, browser dev URL exposed, session exited cleanly on `Ctrl+C`
- Commit candidates:
  - remove stale interaction-mode toolbar references so `wails dev` can start on `main`
- Docs updated:
  - `docs/v2/designs/2026-03-29-v2-main-wails-dev-build-fix.md`
  - `docs/v2/plans/main-wails-dev-build-fix.md`
- Open review questions:
  - 없음

**Ready for finalize:** no

## Finalize Entry Criteria

- verify evidence가 기록됐다.
- 추가 blocker가 없다.

## Handoff to Finalize

- Review summary:
  - `canvas-toolbar`에 남아 있던 제거된 interaction mode 잔여 코드를 제거해 `wails dev` compile blocker를 복구했다.
- Commit list:
  - `e2cd390`: Restore Wails dev startup after the builder toolbar regression
- Docs updated:
  - `docs/v2/designs/2026-03-29-v2-main-wails-dev-build-fix.md`
  - `docs/v2/plans/main-wails-dev-build-fix.md`
- Follow-up candidates:
  - 필요하면 이후 별도 slice에서 `wails dev`가 유발하는 lockfile drift 원인을 정리한다.
