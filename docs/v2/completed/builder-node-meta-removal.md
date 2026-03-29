---
plan: builder-node-meta-removal
revision: 1
status: verified
branch: feat/v2-builder-node-meta-removal
created_at: 2026-03-29T22:49:29+09:00
pr_number: 10
pr_url: https://github.com/kyh0703/sipflow/pull/10
published_at: 2026-03-30T00:03:19+09:00
---

# Builder Node Meta Removal

## Goal

- flow builder 노드 카드 상단의 category/source 메타 정보를 제거해 노드 시각 정보를 더 간결하게 만든다.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md`
- `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`

## Success Criteria

- `NodeShell`이 더 이상 category/source 메타 줄을 렌더하지 않는다.
- command/event 노드는 header metadata 전용 SIP instance 계산을 제거한다.
- side handle, title, summary, status badge 동작은 유지된다.
- 관련 테스트와 `frontend` build가 통과한다.

## Workspace

- Branch: feat/v2-builder-node-meta-removal
- Base: main
- Isolation: current workspace only
- Created by: add-feature scoped planning

## Code Mutation

- yes

## Baseline Command

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`

## Cleanup Policy

- finishing-plan 또는 후속 정리에서 docs 상태와 branch 전략을 닫는다.

## Planned Files

- Create:
  - `docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md`
  - `docs/v2/plans/builder-node-meta-removal.md`
- Modify:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `docs/v2/plans/builder-node-meta-removal.md`
- Read:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
- Test:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `cd frontend && npm run build`
- Docs to update:
  - `docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md`
  - `docs/v2/plans/builder-node-meta-removal.md`

## Task 1: Remove redundant node header metadata
**Status:** done
**Entry criteria:**
- builder 노드 카드가 category/source 메타 텍스트를 렌더한다.
**Exit criteria:**
- 상단 메타 줄이 제거되고 관련 node props/계산이 정리된다.
**Verification:**
- `node-shell` 테스트와 `frontend` build가 현재 구조를 반영한다.

- [x] Step 1
  - Files:
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - Run:
    - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
    - `cd frontend && npm run build`
  - Expected:
    - 보조 메타 줄은 사라지고 기존 title/summary/status/handle 동작은 유지된다.
  - Commit intent:
    - builder node card를 더 간결한 정보 구조로 정리한다.
  - Verification result:
    - `2026-03-29`: `NodeShell`의 category/source 메타 줄을 제거했고 title, summary, status badge, side handle 구조는 유지했다.
    - `2026-03-29`: `command-node.tsx`, `event-node.tsx`에서 header metadata 전용 assigned SIP instance 계산을 제거했다.
    - `2026-03-29`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx` 통과. `1` file, `3` tests passed.
    - `2026-03-29`: `cd frontend && npm run build` 통과. `✓ built in 1.94s`.
  - Review notes:
    - command/event의 assigned SIP instance 계산은 header metadata 제거 범위 내에서만 정리한다.

## Execution Progress Summary

- Completed tasks:
  - Task 1: Remove redundant node header metadata
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for verify:** yes

## Verify Entry Criteria

- `NodeShell` 메타 줄 제거가 코드와 테스트에 반영됐다.
- `frontend` build 결과가 수집됐다.

## Handoff to Verify

- Verification evidence:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx` -> `1 passed`, `3 tests passed`
  - `cd frontend && npm run build` -> `✓ built in 1.94s`
- Commit candidates:
  - simplify builder node cards by removing redundant header metadata
- Docs updated:
  - `docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md`
  - `docs/v2/plans/builder-node-meta-removal.md`
- Open review questions:
  - 없음

**Ready for finish:** yes

## Finish Entry Criteria

- verify evidence가 기록됐다.
- 추가 blocker가 없다.

## Handoff to Finish

- Review summary:
  - builder node 공통 헤더에서 category/source 메타를 제거하고, 그 메타를 위해서만 존재하던 command/event instance lookup을 같이 정리했다.
- Finish decision:
  - `PR merged -> local closeout complete`
- Finish rationale:
  - PR `#10`이 `main`에 merge된 뒤 로컬 `main`을 `origin/main`으로 fast-forward 했다.
  - repo config 때문에 `git pull --ff-only`는 unstaged local changes에서 막혔고, 같은 결과로 `git fetch origin main` 뒤 `git merge --ff-only origin/main`을 사용했다.
  - post-merge health check를 다시 실행했고 local feature branch를 삭제한 뒤 문서를 `docs/v2/completed/`로 이동했다.
- Commit list:
  - `2fb748f` — `Remove redundant builder node metadata from the canvas`
  - `8674d39` — `Capture PR handoff for the builder node cleanup`
- Docs updated:
  - `docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md`
  - `docs/v2/completed/builder-node-meta-removal.md`
- Follow-up candidates:
  - 필요하면 이후 slice에서 노드 body detail도 더 줄일 수 있다.

## Verification

- `2026-03-29`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `2026-03-29`: `cd frontend && npm run build`
- `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `2026-03-30`: `cd frontend && npm run build`
- 결과:
  - `node-shell.test.tsx` 통과
  - `frontend` build 통과
