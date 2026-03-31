# Resizable Handle Hover Gap Fix

## Goal
- 공용 resizable handle이 hover/focus일 때만 보이도록 바꾸고, separator hit area가 패널 사이 공백처럼 보이는 문제를 제거한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-resizable-handle-hover-gap-fix.md`

## Workspace
- Branch: feat/v2-resizable-handle-hover-gap-fix
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 공용 `ResizableHandle`이 레이아웃 공간을 덜 차지하도록 조정하고 indicator를 hover/focus 중심으로만 노출한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/components/ui/resizable.tsx`
- Read Context:
  - `docs/v2/designs/2026-03-31-v2-resizable-handle-hover-gap-fix.md`
- Checks:
  - `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: orientation별 separator class와 hover-only visibility 계약을 테스트로 고정하고 build까지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/components/ui/resizable.test.tsx`
- Read Context:
  - `frontend/src/components/ui/resizable.tsx`
  - `docs/v2/designs/2026-03-31-v2-resizable-handle-hover-gap-fix.md`
- Checks:
  - `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- flow console 상단 공백은 공용 separator footprint에서 오는 회귀로 보고, console 전용 레이아웃 변경 없이 닫는다.
