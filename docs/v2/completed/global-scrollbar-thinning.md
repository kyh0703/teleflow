# Global Scrollbar Thinning

## Goal
- 앱 전역의 기본 스크롤바를 얇고 덜 튀는 스타일로 조정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-31-v2-global-scrollbar-thinning.md`

## Workspace
- Branch: feat/v2-global-scrollbar-thinning
- Base: main
- Isolation: required

## Task Graph
### Task T1
- Goal: 전역 CSS에 cross-browser thin scrollbar 스타일을 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/index.css`
- Read Context:
  - `frontend/src/main.tsx`
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
- Checks:
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 사용자 요청은 "숨김 또는 얇게"였지만, 우선 사용성 리스크가 더 낮은 thin scrollbar를 기본안으로 적용한다.
