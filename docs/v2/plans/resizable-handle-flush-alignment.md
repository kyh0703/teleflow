# Resizable Handle Flush Alignment

## Goal
- 공용 resizable handle이 세로/가로 양쪽 패널 경계에 더 밀착돼 보이도록 indicator 두께와 기본 가시성을 조정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/v2/designs/2026-03-31-v2-resizable-handle-flush-alignment.md`
- `docs/v2/designs/2026-03-31-v2-flow-console-resize-handle-width.md`

## Workspace
- Branch: feat/v2-resizable-handle-flush-alignment
- Base: main
- Isolation: recommended
- Created by: add-feature follow-up in root workspace

## Task Graph
### Task T1
- Goal: 공용 `ResizableHandle` indicator를 2px 기준선과 상시 기본 가시성으로 조정해 “떠 있는” 인상을 줄인다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/components/ui/resizable.tsx`
  - `frontend/src/components/ui/resizable.test.tsx`
  - `docs/v2/designs/2026-03-31-v2-resizable-handle-flush-alignment.md`
  - `docs/v2/plans/resizable-handle-flush-alignment.md`
- Read Context:
  - `frontend/src/layouts/flow-console-panel.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 구현 범위는 공용 handle 스타일과 해당 회귀 테스트로 제한한다.
