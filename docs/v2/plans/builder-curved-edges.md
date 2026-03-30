# Builder Curved Edges

## Goal

- scenario builder의 branch edge를 곡선으로 바꾸되, 끝 화살표와 기존 label/animation 동작은 유지한다.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-builder-curved-edges.md`
- `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`

## Success Criteria

- `branch-edge.tsx`가 직선 대신 곡선 path를 렌더링한다.
- edge label과 animation이 새 path를 따라간다.
- `markerEnd` 화살표가 유지된다.
- 새 연결 preview가 실제 edge와 어긋나지 않는다.
- 관련 Vitest와 `frontend` build가 통과한다.

## Workspace

- Branch: feat/v2-builder-curved-edges
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Code Mutation

- yes

## Baseline

- Command: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx`
- Result: passed in the isolated worktree after `npm ci`

## Cleanup Policy

- finishing-plan 또는 후속 closeout에서 docs 상태와 branch/worktree를 정리한다.

## Planned Files

- Create:
  - `docs/v2/designs/2026-03-30-v2-builder-curved-edges.md`
  - `docs/v2/plans/builder-curved-edges.md`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Modify:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `docs/v2/plans/builder-curved-edges.md`
- Delete:
  - `frontend/src/features/scenario/builder/components/connection-line.tsx`
- Read:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Test:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/edges/branch-edge.test.tsx`
  - `cd frontend && npm run build`
- Docs to update:
  - `docs/v2/designs/2026-03-30-v2-builder-curved-edges.md`
  - `docs/v2/plans/builder-curved-edges.md`

## Tasks

### Task 1: Replace straight branch edge geometry with curved geometry
- Goal: 실제 builder edge와 새 연결 preview가 곡선 기준으로 맞춰지게 만든다.
- Files: `frontend/src/features/scenario/builder/edges/branch-edge.tsx`, `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/builder/components/canvas.test.tsx`, `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Verification: targeted Vitest + `frontend` build
- [x] Step 1
  - 곡선 path util로 branch edge geometry를 교체한다.
- [x] Step 2
  - preview line override를 제거하거나 기본 동작으로 맞춘다.
- [x] Step 3
  - 화살표 유지와 path 기반 animation/label 위치를 테스트로 고정한다.

### Task 1 Result

- `branch-edge.tsx`가 `getBezierPath()`를 사용하도록 바뀌었고, label/animation도 같은 곡선 path를 따라간다.
- `canvas.tsx`에서 custom `connectionLineComponent`를 제거하고 `ConnectionLineType.Bezier`를 명시했다.
- `defaultEdgeOptions.markerEnd`는 그대로 유지되어 끝 화살표가 남는다.
- unused `connection-line.tsx`를 삭제했다.

## Verification

- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/edges/branch-edge.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - 수동으로 builder canvas에서 edge 곡률과 arrowhead 확인
- Last verification summary:
  - `2026-03-30`: worktree에서 `frontend` 의존성을 `npm ci`로 설치한 뒤 baseline test, targeted Vitest, `frontend` build를 모두 통과했다.
- Evidence:
  - `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx` -> `1 file`, `1 test` passed
  - `2026-03-30`: `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/edges/branch-edge.test.tsx` -> `2 files`, `2 tests` passed
  - `2026-03-30`: `cd frontend && npm run build` -> `vite v5.4.21`, `✓ built in 6.70s`
- Open issues:
  - Optional manual canvas 확인은 아직 실행하지 않았다.
- Ready for finish: yes

## Notes

- `connectionLine` 제거만으로는 저장된 edge가 곡선으로 바뀌지 않으므로 `branch-edge.tsx` 수정이 중심이다.
