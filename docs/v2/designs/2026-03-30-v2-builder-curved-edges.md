---
feature: builder-curved-edges
status: plan_ready
created_at: 2026-03-30T09:31:55+09:00
---

# Builder Curved Edges

## Goal

- scenario builder의 기본 엣지를 React Flow `Computing Flows` 예시처럼 곡선으로 보이게 만든다.
- 기존 연결 끝 화살표는 유지한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`가 커스텀 직선 path를 직접 만들고 있다.
  - `frontend/src/features/scenario/builder/components/connection-line.tsx`도 직선 preview path를 사용한다.
  - `connectionLine` 설정만 제거하면 드래그 중 preview만 바뀌고, 저장된 branch edge는 여전히 직선으로 남는다.
  - 기본 화살표는 `canvas.tsx`의 `defaultEdgeOptions.markerEnd`로 주입된다.
- User brief:
  - 현재 직선 엣지를 React Flow `Computing Flows` 예시처럼 곡선으로 보이게 하고 싶다.
  - 필요하다면 `connection line` 제거도 검토한다.
  - 연결 끝 화살표는 반드시 유지해야 한다.

## Plan Handoff

### Scope for Planning

- `branch-edge.tsx`의 직선 edge geometry를 곡선 geometry로 바꾼다.
- label 위치와 edge animation path가 새 곡선 path를 따라가도록 맞춘다.
- custom `connectionLine` override가 곡선 edge와 어긋나면 제거하거나 기본 동작으로 되돌린다.
- `defaultEdgeOptions.markerEnd` 기반 화살표 표시를 유지한다.
- 관련 테스트와 builder build 검증 범위만 갱신한다.

### Success Criteria

- canvas에 이미 존재하는 branch edge가 직선이 아니라 곡선으로 렌더링된다.
- 새로 연결할 때 preview line이 실제 edge와 크게 어긋나지 않는다.
- branch edge 끝 화살표가 계속 보인다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- node handle 위치 변경
- edge branch 조건/색상 규칙 변경
- edge reconnect 또는 다중 handle routing 추가

### Open Questions

- 없음. 현재 범위는 기존 custom edge path를 곡선으로 바꾸는 단일 slice로 닫힌다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/edges/branch-edge.test.tsx`
- `cd frontend && npm run build`
