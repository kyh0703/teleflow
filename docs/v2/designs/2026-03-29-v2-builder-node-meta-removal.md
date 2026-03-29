---
feature: builder-node-meta-removal
status: plan_ready
created_at: 2026-03-29T22:49:29+09:00
---

# Builder Node Meta Removal

## Goal

- scenario builder 노드 카드 상단의 보조 메타 정보(`SIP / Instance`, `Action / Command`, 연결된 SIP instance 이름)를 제거해 카드 정보를 더 단순하게 만든다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-29-v2-builder-handle-simplification.md`
- Existing system facts:
  - 모든 builder 노드는 `NodeShell` 공통 헤더를 사용한다.
  - 현재 `NodeShell`은 title 위에 category/source 메타 줄을 렌더한다.
  - command/event 노드는 이 메타 줄을 위해 assigned SIP instance를 계산한다.
- User brief:
  - 지금 그려진 노드들에서 `SIP / Instance`, `Action / Command`, SIP Instance 같은 보조 정보는 없어도 될 것 같다.
  - 해당 부분을 삭제하고 싶다.

## Plan Handoff

### Scope for Planning

- `NodeShell`에서 category/source 메타 줄을 제거한다.
- node 컴포넌트들이 더 이상 전달하지 않는 header metadata props를 정리한다.
- command/event 노드에서 header metadata 전용 SIP instance 계산을 제거한다.
- 관련 테스트와 실행 계획 문서를 현재 UI에 맞게 갱신한다.

### Success Criteria

- builder 노드 카드 상단에서 category/source 메타 텍스트가 더 이상 보이지 않는다.
- 노드 title, summary, 상태 badge, handle 동작은 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- properties panel 문구 변경
- node detail body 정보 재설계
- handle/edge 연결 규칙 변경

### Open Questions

- 없음. 이번 범위는 공통 헤더 메타 제거로 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`
