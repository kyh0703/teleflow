---
feature: running-flow-visibility
status: plan_ready
created_at: 2026-05-04T12:10:00+09:00
---

# Running Flow Visibility

## Goal

- scenario 실행 중 현재 시작/진행 중인 노드와 흐름이 canvas에서 즉시 보이도록 active execution visual state를 강화한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-08-v3-continuous-edge-flow-animation-during-execution.md`
- Existing system facts:
  - canvas는 execution store의 `nodeStates`를 읽어 running node의 incoming edge animation을 동기화한다.
  - edge stream은 흐름 방향을 보여주지만, 넓은 canvas에서 어떤 node가 현재 시작/진행 중인지 노드 자체의 시각적 강조가 약하다.
  - screenshot 기준 dark canvas에서 여러 branch가 동시에 있을 때 active branch와 idle branch 구분이 충분히 선명하지 않다.
  - 기존 node renderer들은 node status를 직접 시각화하는 공통 contract가 제한적이므로, execution state를 builder node data 또는 className으로 전달하는 방식이 필요할 수 있다.
- Bug brief:
  - 사용자가 scenario를 실행하면 실행 흐름이 잘 안 보여 어디가 시작되고 있는지 모르겠다.
  - 노드 테두리 표시나 다른 방식으로 현재 실행 위치를 가시적으로 보여야 한다.
- Reproduction:
  - `/flow/:scenarioId`에서 여러 SIP/command/event branch가 있는 scenario를 실행한다.
  - canvas를 보면 edge motion은 있어도 현재 시작 노드나 active node가 한눈에 들어오지 않는다.
- Expected vs Actual:
  - Expected: 실행 중인 node/branch가 idle node와 명확히 구분되고, 시작 지점과 현재 진행 위치를 즉시 파악할 수 있다.
  - Actual: 노드의 시각적 상태 변화가 약해 실행 흐름 시작점과 진행 위치를 놓치기 쉽다.
- Suspected Cause:
  - execution progress visual이 edge stream에 치우쳐 있고 node-level active/running/completed/failed affordance가 부족하다.
- Regression Risk:
  - node selection/drag/connect hit area와 React Flow rendering className을 건드릴 경우 builder interaction 회귀가 생길 수 있다.
  - 색상/테두리 변경이 dark/light theme 대비나 기존 selected/failure 스타일과 충돌할 수 있다.

## Plan Handoff
### Scope for Planning
- execution `nodeStates`를 canvas node render에 전달해 active/running node를 node-level visual로 표현한다.
- running node는 두꺼운 accent border, subtle glow, 또는 pulse ring 등으로 idle node와 명확히 구분한다.
- completed/failed 상태가 이미 있다면 과하지 않은 secondary state를 유지하되 이번 bug의 우선순위는 running/current node visibility다.
- existing edge stream behavior는 유지하고, node visibility 보강만 최소 변경으로 추가한다.
- dark/light theme에서 contrast가 확보되도록 Tailwind class 또는 CSS variable 기반 스타일을 사용한다.
- 관련 canvas/node renderer tests를 추가하거나 갱신해 execution state가 node visual class/data로 전달되는 계약을 고정한다.

### Success Criteria
- scenario 실행 중 현재 running node가 idle node보다 명확하게 보인다.
- 첫 실행 node 또는 현재 진행 node를 사용자가 screenshot 같은 넓은 canvas에서도 즉시 찾을 수 있다.
- node selection, dragging, connecting, edge animation behavior는 유지된다.
- light/dark theme에서 active visual이 과도하게 레이아웃을 흔들지 않는다.
- 관련 frontend tests와 build가 통과한다.

### Non-Goals
- backend execution event contract 변경
- execution timeline/log UI 변경
- 전체 node 디자인 시스템 재설계
- edge animation 알고리즘 변경
- SIP/PBX domain label 번역 또는 copy 변경

### Open Questions
- 없음. 기본 구현은 running node 테두리/글로우 강조로 진행한다.

### Suggested Validation
- `npm --prefix frontend exec vitest run -- --root frontend src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes`
- `npm --prefix frontend exec vitest run -- --root frontend`
- `npm --prefix frontend run build`
- manual: dark theme에서 scenario 실행 시 running node가 accent border/glow로 즉시 구분되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/*`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - 관련 node component tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - node shared wrapper/style helper가 있다면 해당 파일
- Likely sequential dependencies:
  - canvas에서 execution node state 전달 contract를 먼저 정한 뒤 node renderer visual과 tests를 맞춘다.
