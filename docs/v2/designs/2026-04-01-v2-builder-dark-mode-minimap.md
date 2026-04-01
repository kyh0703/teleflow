---
feature: builder-dark-mode-minimap
status: plan_ready
created_at: 2026-04-01T22:25:00+09:00
---

# Builder Dark Mode MiniMap

## Goal

- scenario builder의 다크 모드에서 React Flow MiniMap이 기본 밝은 썸네일처럼 보이지 않도록, 현재 builder 다크 톤에 맞는 minimap surface와 node tint를 적용한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-builder-node-category-colors.md`
  - `docs/v2/designs/2026-03-31-v2-builder-unified-selection-color.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`는 `useTheme().resolvedTheme`를 이미 읽고 있으며, background dot color도 theme별로 분기한다.
  - builder canvas의 minimap은 현재 `<MiniMap />` 기본 props만 사용해서 React Flow 기본 dark thumbnail 색을 그대로 노출한다.
  - React Flow `MiniMap`는 `bgColor`, `maskColor`, `maskStrokeColor`, `nodeColor`, `nodeStrokeColor`, `nodeBorderRadius` 같은 props로 표면과 node 표현을 조절할 수 있다.
  - 현재 builder node는 sip instance / command / event 세 카테고리를 사용하므로 minimap에서도 최소한 neutral dark surface + subdued node tint 정도는 제공할 수 있다.
- User brief:
  - 다크 모드일 때 minimap 색상이 마음에 들지 않는다.
  - React Flow dark mode example 같은 기본 다크 미니맵 대신, 우리 제품 문서와 톤에 맞게 더 정리하고 싶다.

## Plan Handoff
### Scope for Planning
- `canvas.tsx`의 minimap에 dark/light theme별 props를 추가해 dark mode에서 너무 밝은 panel과 viewport mask를 제품 톤에 맞게 바꾼다.
- minimap node 색은 builder 본문보다 단순화하되, dark mode에서 흰색 블록처럼 튀지 않게 neutral tinted palette를 사용한다.
- viewport mask와 border contrast를 조절해 현재 보이는 영역은 읽히되 minimap 전체가 과하게 하얗게 보이지 않게 한다.
- 기존 canvas interaction, node/edge rendering, toolbar 동작은 유지한다.

### Success Criteria
- dark mode에서 minimap 배경과 node 썸네일이 현재 canvas와 어울리는 어두운 톤으로 보인다.
- viewport mask가 여전히 읽히지만, minimap 전체가 밝은 회색/흰색 박스처럼 튀지 않는다.
- light mode 인상은 크게 망가지지 않는다.
- 관련 canvas test와 `frontend` build가 통과한다.

### Non-Goals
- minimap interactive pan/zoom 기능 추가
- minimap custom SVG node component 도입
- builder node 본문 디자인 변경
- canvas 배경 패턴이나 edge 색 전체 재설계

### Open Questions
- 없음. 이번 범위는 `MiniMap` props 조정과 그에 대한 테스트 보강만으로 닫는다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 dark mode로 전환했을 때 minimap surface, viewport mask, node tint가 canvas 배경과 자연스럽게 어울리는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - minimap theme props: `frontend/src/features/scenario/builder/components/canvas.tsx`
  - regression test: `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Likely sequential dependencies:
  - theme token 결정을 먼저 하고, 그다음 canvas test expectation을 맞춘다.
