---
feature: builder-edge-design-colors
status: plan_ready
created_at: 2026-04-22T13:26:18+09:00
---

# Builder Edge Design Colors

## Goal

- scenario builder edge 색상을 `docs/DESIGN.md`의 palette와 역할에 맞게 조정해, 현재 slate/cyan 중심 edge보다 제품 디자인과 더 일관되게 보이게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/DESIGN.md`
- Existing system facts:
  - builder edge renderer는 `frontend/src/features/scenario/builder/edges/branch-edge.tsx`의 `BranchEdge`가 소유한다.
  - 현재 기본 edge stroke는 `#cbd5e1`, selected stroke는 `#0ea5e9`, failure stroke는 `#e7a7b3`다.
  - 새 connection preview와 arrow marker 기본색은 `frontend/src/features/scenario/builder/components/canvas.tsx`에서 `#cbd5e1`로 지정한다.
  - `docs/DESIGN.md`는 interactive color로 Blue 450 `#5b76fe`, pressed color `#2a41b6`, border `#c7cad5`, coral/red palette를 제시한다.
- User brief:
  - `edge색상이 맘에 안들거든 우리 DESIGN.md파일 보고 적절한 색으로 엣지 색상 변경해줘`

## Plan Handoff
### Scope for Planning
- builder branch edge 기본/selected/failure/active stream 색상을 `docs/DESIGN.md` palette에 맞춘다.
- connection preview line과 default arrow marker 색상도 새 기본 edge 색상과 일치시킨다.
- 색상 contract를 `branch-edge.test.tsx` 및 필요 시 `canvas.test.tsx`로 고정한다.

### Success Criteria
- 기본 branch edge와 connection preview가 Blue 450 `#5b76fe` 기반으로 보인다.
- selected branch edge는 pressed interactive color `#2a41b6` 기반으로 기본 edge와 명확히 구분된다.
- failure branch edge는 DESIGN red/coral role을 쓰며 기본 edge와 의미적으로 구분된다.
- active edge stream은 같은 edge role 색상을 유지해 실행 중 흐름이 기존보다 디자인 palette 안에서 보인다.
- 관련 frontend tests와 build가 통과한다.

### Non-Goals
- edge geometry, animation timing, connection validation 변경
- node/minimap 색상 전면 개편
- execution timeline SIP arrow 색상 변경
- `docs/DESIGN.md` 자체 수정

### Open Questions
- 없음. 색상 선택은 `docs/DESIGN.md` palette와 현재 builder edge role 기준으로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/edges/branch-edge.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow/:id에서 기본 edge, selected edge, failure edge, 새 연결 preview가 DESIGN palette와 어울리는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - edge renderer and tests: `frontend/src/features/scenario/builder/edges/branch-edge.tsx`, `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
  - canvas connection preview and tests: `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Likely sequential dependencies:
  - 먼저 edge color constants/renderer를 정한 뒤 canvas preview/marker와 tests를 같은 contract로 맞춘다.
