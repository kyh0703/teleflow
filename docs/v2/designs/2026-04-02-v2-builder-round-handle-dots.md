---
feature: builder-round-handle-dots
status: plan_ready
created_at: 2026-04-02T22:17:00+09:00
---

# Builder Round Handle Dots

## Goal

- scenario builder 노드 핸들을 테두리 있는 직사각형 인상에서 벗어나, 더 가볍고 단순한 원형 점 스타일로 바꾼다.
- 핸들 연결 규칙과 interaction은 그대로 두고, 시각적 모양만 원형·무테로 정리한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
- Existing system facts:
  - 현재 builder 노드 핸들 클래스는 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`의 `invisibleHandleClassName`에 정의돼 있다.
  - 현재 핸들은 `!h-3 !w-3 !border-2 !border-background !bg-slate-500` 조합으로 그려져, 작은 직사각형 + 외곽선처럼 보인다.
  - `LimitHandle`은 연결 수 제한만 담당하고 시각 스타일은 `NodeShell` 쪽 `className`에서 결정된다.
- User brief:
  - 노드 핸들이 테두리 있는 직사각형처럼 보인다.
  - 동그랗게 바꿔 달라.
  - 테두리는 없애 달라.

## Plan Handoff

### Scope for Planning

- `NodeShell`의 공용 handle class를 원형·무테 점 형태로 바꾼다.
- connecting source/target 상태에서 쓰는 색상 강조는 유지하되, 사각형/테두리 인상은 제거한다.
- 관련 `NodeShell` 테스트를 갱신해 handle class contract를 고정한다.

### Success Criteria

- SIP Instance, command, event 노드의 핸들이 모두 원형으로 렌더된다.
- 핸들에 기존 외곽선(border) 스타일이 남지 않는다.
- 연결 중 강조 색상은 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- handle 위치 변경
- handle 크기 대폭 확대/축소
- edge routing, connectability, connection count 로직 변경

### Open Questions

- 없음. 이번 범위는 handle shape/style만 바꾸는 시각 조정으로 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Likely sequential dependencies:
  - handle class를 먼저 바꾸고, 그다음 test expectation을 같은 contract로 맞추는 순서가 가장 안전하다.
