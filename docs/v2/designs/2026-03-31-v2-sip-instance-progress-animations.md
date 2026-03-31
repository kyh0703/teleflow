---
feature: sip-instance-progress-animations
status: plan_ready
created_at: 2026-03-31T22:53:57+09:00
---

# SIP Instance Progress Animations

## Goal

- `/flow`에서 시나리오를 실행할 때 각 SIP Instance 체인이 어디까지 진행됐는지 edge animation과 instance 상태로 더 분명하게 보여 준다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-31-v2-flow-run-status-subscription.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`는 현재 `actionLogs.sipMessage` 기준으로만 outgoing edge에 particle animation을 추가한다.
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`는 edge별 animation queue를 받아 단일 점을 path 위로 흘려 보낸다.
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`는 전역 execution status만 보고 있어 시나리오 실행 중이면 모든 SIP Instance가 running처럼 보일 수 있다.
  - command/event node는 이미 `useExecutionNodeState(nodeId)`로 개별 실행 상태를 렌더링한다.
- User brief:
  - SIP 인스턴스별로 실행 버튼을 눌렀을 때 진행 상태를 애니메이션으로 볼 수 있었으면 좋겠다.
  - React Flow animating edges 예시처럼 어디까지 진행됐는지 확인할 수 있으면 좋겠다.

## Plan Handoff
### Scope for Planning
- edge animation 트리거를 SIP message 중심에서 “실제 node 실행 진행” 중심으로 확장해, SIP Instance에서 시작된 각 체인의 진행 위치를 표시한다.
- 시작 node가 실행되면 SIP Instance -> 첫 node edge가 반응하고, 이후 node 전환 시 실제로 도달한 edge만 애니메이션이 흐르도록 만든다.
- SIP Instance node는 전역 running이 아니라 자기 체인 진행 상태를 기반으로 running/completed/failed affordance를 표시한다.
- 기존 command/event node status badge, execution toolbar 동작, backend event schema는 가능한 한 유지한다.

### Success Criteria
- 시나리오 실행 시 각 SIP Instance 체인별로 현재 진행이 edge animation으로 보인다.
- SIP Instance node가 더 이상 “모든 인스턴스 일괄 running”처럼 보이지 않고, 자기 체인 상태에 맞게 반응한다.
- 병렬로 여러 SIP Instance 체인이 실행돼도 애니메이션과 상태가 서로 섞이지 않는다.
- 기존 branch edge label/failure styling과 command/event node status는 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals
- execution timeline/ladder diagram 재설계
- backend Go 이벤트 payload 확장이나 새 runtime event 추가
- edge animation을 전체 실행 이력 replay처럼 영구 보관하는 기능

### Open Questions
- 없음. 현재 frontend가 가진 node state + graph 정보만으로 단일 feature를 닫는 방향이 우선이다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/edges/branch-edge.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow`에서 2개 이상 SIP Instance를 가진 시나리오를 실행해 체인별 진행 위치가 구분되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - execution progress derivation: `frontend/src/features/execution/store/*`, `frontend/src/features/execution/types/*`
  - canvas/edge rendering: `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - instance node UI/tests: `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`, 관련 테스트
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/execution/store/execution-store.ts`
- Likely sequential dependencies:
  - progress event/derived state shape를 먼저 정한 뒤 canvas와 sip instance node 렌더링을 맞춘다.
