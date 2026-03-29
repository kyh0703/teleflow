---
plan: builder-handle-simplification
revision: 1
status: verified
branch: feat/v2-builder-handle-simplification
created_at: 2026-03-29T19:13:43+09:00
pr_number: 7
pr_url: https://github.com/kyh0703/sipflow/pull/7
published_at: 2026-03-29T20:26:24+09:00
---

# Builder Handle Simplification

## Goal

- flow builder의 `easy-connect` overlay와 `drag` / `connect` mode 분기를 제거하고, side handle 기반의 기본 interaction으로 단순화한다.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
- `docs/v1/completed/2026-03-23-easy-connect-node-handles.md`
- `docs/v1/completed/2026-03-24-v1-5-link-mode-stabilization.md`

## Success Criteria

- `sipInstance`는 오른쪽 source handle만 가진다.
- command/event 노드는 왼쪽 target, 오른쪽 source handle을 각각 1개씩 가진다.
- 사용자는 별도 모드 전환 없이 드래그와 연결을 수행할 수 있다.
- `interactionMode`, toolbar mode toggle, `Space` 기반 mode 전환, `easy-connection` 의존성이 제거된다.
- 관련 테스트와 `frontend` build가 통과한다.

## Workspace

- Isolation: required
- Branch: feat/v2-builder-handle-simplification
- Created by: exec-plan via git-worktree

## Code Mutation

- yes

## Baseline Command

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`

## Cleanup Policy

- finishing-plan cleans local branch/worktree after PR merge / cancel-plan cleans local branch/worktree and deletes the plan on permanent PR rejection

## Planned Files

- Create:
  - none
- Modify:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `docs/v2/plans/builder-handle-simplification.md`
- Delete:
  - `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
  - `frontend/src/features/scenario/builder/lib/easy-connection.ts`
- Read:
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/limit-handle.tsx`
- Test:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - `cd frontend && npm run build`
- Docs to update:
  - `docs/v2/plans/builder-handle-simplification.md`
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`

## Task 1: Remove interaction mode scaffolding
**Status:** done
**Entry criteria:**
- builder가 `interactionMode` 상태와 mode toggle UI를 사용 중이다.
**Exit criteria:**
- context, keybinding, canvas, toolbar에서 mode-specific 분기가 제거된다.
**Verification:**
- 관련 테스트가 mode 제거 이후 기대 동작으로 갱신된다.

- [x] Step 1
  - Files:
    - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
    - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.test.tsx`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - Run:
    - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - Expected:
    - mode toggle UI와 `Space` 전환이 제거되고, canvas는 기본적으로 drag + connect를 함께 허용한다.
  - Commit intent:
    - builder interaction model을 단일 기본 모드로 단순화한다.
  - Verification result:
    - `2026-03-29`: 완료. `interactionMode` 상태, toolbar mode toggle, `Space` mode shortcut을 제거했고 canvas는 항상 drag + connect를 함께 허용하도록 정리했다.
    - `2026-03-29`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx` 통과.
  - Review notes:
    - 삭제 후 `Ctrl/Cmd+S`, undo/redo, delete shortcut은 유지해야 한다.

## Task 2: Replace easy-connect overlays with explicit side handles
**Status:** done
**Entry criteria:**
- node shell이 full overlay handle과 `easy-connection` geometry를 사용 중이다.
**Exit criteria:**
- side handle 배치가 `sipInstance: source only`, `others: target + source`로 고정된다.
**Verification:**
- node shell 테스트와 builder build가 새 handle 구조를 반영한다.

- [x] Step 1
  - Files:
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
    - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
    - `frontend/src/features/scenario/builder/lib/easy-connection.ts`
  - Run:
    - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
    - `cd frontend && npm run build`
  - Expected:
    - overlay handle 없이 left/right handle만 남고 branch edge는 표준 좌표를 사용한다.
  - Commit intent:
    - handle 구조와 edge geometry를 explicit anchor 기반으로 단순화한다.
  - Verification result:
    - `2026-03-29`: 완료. `NodeShell`은 full overlay 대신 left/right side handle을 사용하고, `sipInstance`는 기존처럼 source handle만 렌더한다.
    - `2026-03-29`: `branch-edge.tsx`는 표준 XYFlow anchor 좌표를 사용하도록 단순화했고 `easy-connection.ts`를 제거했다.
    - `2026-03-29`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx` 통과.
    - `2026-03-29`: `cd frontend && npm run build` 통과.
  - Review notes:
    - 기존 single in/out 제한과 `sipInstance` target 금지 규칙은 유지해야 한다.

## Task 3: Record verification evidence and close the cleanup slice
**Status:** done
**Entry criteria:**
- 코드와 테스트 갱신이 완료됐다.
**Exit criteria:**
- plan 문서에 실행 근거와 남은 리스크가 기록된다.
**Verification:**
- targeted tests + build evidence가 문서에 채워진다.

- [x] Step 1
  - Files:
    - `docs/v2/plans/builder-handle-simplification.md`
  - Run:
    - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
    - `cd frontend && npm run build`
  - Expected:
    - verification evidence가 문서에 기록되고 verify-ready 상태가 된다.
  - Commit intent:
    - cleanup slice의 검증 근거를 남긴다.
  - Verification result:
    - `2026-03-29`: targeted Vitest `4` files, `8` tests passed.
    - `2026-03-29`: `cd frontend && npm run build` -> `✓ built in 1.92s`.
  - Review notes:
    - UI 수동 확인은 별도 증거가 없으면 미실시로 남긴다.
    - clean worktree setup 중 `npm ci`는 현재 `frontend/package-lock.json` sync 문제로 실패했으며, feature diff 범위를 줄이기 위해 lockfile은 이번 plan에 포함하지 않았다.

## Execution Progress Summary

- Completed tasks:
  - Task 1: Remove interaction mode scaffolding
  - Task 2: Replace easy-connect overlays with explicit side handles
  - Task 3: Record verification evidence and close the cleanup slice
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for verify:** yes

## Verify Entry Criteria

- interaction mode 제거가 코드와 테스트에 반영됐다.
- side handle 구조가 코드와 테스트에 반영됐다.
- targeted tests와 build 결과가 수집됐다.

## Handoff to Verify

- Verification evidence:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx` -> `4 passed`, `8 tests passed`
  - `cd frontend && npm run build` -> `✓ built in 1.92s`
- Commit candidates:
  - pending
- Docs updated:
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
  - `docs/v2/plans/builder-handle-simplification.md`
- Open review questions:
  - clean install path still needs a separate lockfile sync fix if the team wants `npm ci` to pass in fresh worktrees.

**Ready for finalize:** no

## Finalize Entry Criteria

- verify evidence가 기록됐다.
- 추가 blocker가 없다.

## Handoff to Finalize

- Review summary:
  - pending
- Commit list:
  - none
- Docs updated:
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
  - `docs/v2/plans/builder-handle-simplification.md`
- Follow-up candidates:
  - 필요하면 이후 iteration에서 handle 시각 톤만 별도 조정할 수 있다.
