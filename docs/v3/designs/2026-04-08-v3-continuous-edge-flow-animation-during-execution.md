---
feature: continuous-edge-flow-animation-during-execution
status: plan_ready
created_at: 2026-04-08T17:25:00+09:00
---

# Continuous Edge Flow Animation During Execution

## Goal

- scenario가 실행 중인 동안 현재 진행 중인 edge가 한 번만 번쩍 지나가고 끝나는 대신, 실행이 끝날 때까지 계속 흐르는 것처럼 보이게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 canvas는 node가 `running`으로 바뀌는 순간에만 `addEdgeAnimation()`으로 one-shot animation payload를 queue한다.
  - `BranchEdge`는 queued animation마다 `<circle><animateMotion /></circle>`를 렌더링하고 `duration`이 끝나면 store에서 제거한다.
  - execution store는 시나리오 종료/실패/중지 시점에 `edgeAnimations`를 비우지만, edge가 실행 중인 동안 유지되는 persistent visual state는 따로 없다.
  - edge base color는 현재 `selected`, `failure branch`, `default` 상태에 따라 이미 정해져 있고, 이번 요청은 색상 변경이 아니라 motion 강화다.
- User brief:
  - 실행 중일 때 edge에 애니메이션이 계속 흘러가는 것처럼 보여야 한다.
  - 지금처럼 한 번 지나가고 끝나는 느낌은 부족하다.
  - buildbleu나 예시 이미지처럼 흐름이 살아있는 느낌을 원하지만, 기존 색상 체계는 유지하고 싶다.

## Plan Handoff
### Scope for Planning
- one-shot edge animation contract를 “실행 중인 edge에 지속적으로 표시되는 stream state”까지 표현할 수 있게 확장한다.
- canvas에서 node execution state를 보고 active progress edge를 계산한 뒤, running 동안 유지되고 종료 시 즉시 사라지는 edge visual state를 store에 반영한다.
- `BranchEdge`는 기존 색상 로직을 유지한 채, active stream이 있을 때만 SVG overlay 또는 동등한 방식으로 반복 애니메이션을 렌더링한다.
- component/store tests를 업데이트해 running 동안 persistent animation이 유지되고 execution reset 시 정리되는 계약을 고정한다.

### Success Criteria
- scenario 실행 중 running node의 incoming edge가 execution이 진행되는 동안 계속 흐르는 모션으로 보인다.
- node가 `completed`, `failed`, `idle`로 빠지거나 scenario가 정지/완료되면 edge motion이 즉시 멈춘다.
- edge의 기존 색상 규칙(`selected`, `failure`, `default`)은 바뀌지 않는다.
- 관련 frontend tests와 build가 통과한다.

### Non-Goals
- execution timeline/log 시각화 변경
- node 색상, badge 색상, canvas 배경 톤 변경
- backend execution event 계약 변경
- edge 형태 자체를 완전히 다른 디자인 언어로 재설계하는 일

### Open Questions
- 없음. 이번 slice는 프론트 execution edge motion 지속성만 다룬다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/scenario/builder/edges/branch-edge.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `cd frontend && npm run build`
- `manual: scenario 실행 중 edge가 run 내내 계속 흐르고, 완료/중지 직후 바로 정지하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Likely sequential dependencies:
  - execution store의 edge visual state contract를 먼저 고정한 뒤 canvas와 edge renderer/test를 맞추는 순서가 안전하다.
