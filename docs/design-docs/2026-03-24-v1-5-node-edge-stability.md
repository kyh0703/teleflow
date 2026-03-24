# V1.5 Node And Edge Stability Design

**Goal**
`v1.5`는 새 고급 기능을 추가하기 전에 시나리오 빌더의 graph interaction을 안정화하는 마일스톤이다. 노드와 엣지의 선택, 속성 편집, validation 표시, 실행 상태 표시가 서로 다른 상태 소스를 바라보며 흔들리는 문제를 줄이고, 이후 `v2.0` 기능이 올라가도 깨지지 않는 편집 기반을 만든다.

**Context / Inputs**
- `docs/AGENTS.md`
- `docs/ARCHITECTURE.md`
- `docs/project/overview.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `docs/product-specs/active/v1.4-core-call-stability.md`
- `docs/exec-plans/completed/2026-03-23-node-properties-selection-only.md`
- `docs/exec-plans/completed/2026-03-23-easy-connect-node-handles.md`
- `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- `frontend/src/features/scenario/builder/hooks/use-select.ts`
- `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
- `frontend/src/features/scenario/builder/components/properties-panel.tsx`
- `frontend/src/features/scenario/builder/components/canvas.tsx`
- `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
- `frontend/src/features/scenario/builder/lib/validation.ts`
- `frontend/src/features/scenario/builder/types/scenario.ts`

## Problem Statement

현재 빌더는 노드/엣지 안정화 관점에서 세 가지 구조적 불균형이 있다.

1. 선택 상태가 일관되지 않다.
   - `selectedNodeId`는 별도 state로 유지되지만, 실제 그래프 선택은 XYFlow의 `node.selected` / `edge.selected`에도 동시에 들어간다.
   - `Canvas.onSelectionChange`는 노드만 반영하고 엣지는 무시한다.
   - `useSelect`는 노드 선택 중심이며, properties 패널도 노드만 편집할 수 있다.

2. 속성 편집 경계가 불완전하다.
   - `PropertiesPanel`은 `sipInstance`, `command`, `event`만 처리하고 branch edge 속성은 편집할 수 없다.
   - 현재 edge는 `branchType`, `condition` 데이터를 가지지만 UI에서 이를 안정적으로 선택/수정하는 경로가 없다.
   - 새 노드/엣지 타입이 늘어나면 selection과 properties 분기가 더 쉽게 어긋난다.

3. 시각 상태와 데이터 상태가 분산되어 있다.
   - validation은 `nodeId` 기준만 고려하고 edge 오류는 모델링하지 않는다.
   - node shell의 상태 badge는 실행 상태와 validation 오류를 즉석에서 합성한다.
   - edge는 branch label과 animation만 가지며 selection/error/disabled 같은 graph 상태 표현 규칙이 문서화되어 있지 않다.

이 상태에서 `v2.0`의 분기/반복/고급 시각화 기능을 먼저 추가하면 edge와 properties 경계가 더 복잡해지고, 지금의 중복 상태가 버그 표면을 넓힌다.

## Options Considered

### Option A: 현재 구조를 유지하고 화면별로 patch한다
- `selectedNodeId`는 유지한다.
- edge 편집이 필요할 때마다 `selectedEdgeId` 같은 보조 state를 추가한다.
- properties panel 분기를 계속 늘린다.

**장점**
- 초기 변경량이 가장 작다.
- 급한 UI 버그는 빠르게 막을 수 있다.

**단점**
- selection source가 더 늘어나서 sync 버그가 쉬워진다.
- node/edge 공통 규칙을 문서화하기 어렵다.
- `v2.0` 분기 edge, loop edge가 들어오면 다시 구조를 갈아엎게 된다.

### Option B: graph inspector 상태를 하나로 통합한다
- 선택 대상을 `node | edge | none` 형태의 단일 inspector state로 정의한다.
- properties panel, validation anchor, visual state가 이 inspector state를 기준으로 동작한다.
- node/edge별 editable schema와 derived badge/summary 규칙을 한 계층으로 정리한다.

**장점**
- selection, properties, validation, visual feedback의 기준점이 하나가 된다.
- edge properties 편집을 자연스럽게 추가할 수 있다.
- `v1.5` 이후 `v2.0`의 조건 분기/loop edge 확장에 가장 안정적이다.

**단점**
- 현재 `selectedNodeId` 기반 코드와 테스트를 함께 건드려야 한다.
- 단기적으로는 단순 UI patch보다 변경 폭이 크다.

### Option C: XYFlow internal selection을 source of truth로 삼고 별도 editor state를 최소화한다
- 별도 `selectedNodeId`를 없애고 selection은 모두 React Flow 내부에서 읽는다.
- properties panel은 매 render마다 selected node/edge를 계산한다.

**장점**
- selection 상태 복제는 줄어든다.
- React Flow 기본 모델을 최대한 그대로 따른다.

**단점**
- 저장/undo/validation/toast 같은 editor domain과 결합 지점이 약해진다.
- inspector draft 상태, edge property form, keyboard action 제어가 component 단에서 흩어진다.
- 테스트가 “렌더 시점에 selected 배열 읽기” 패턴으로 분산돼 장기 유지보수성이 낮다.

### Recommended Option
- **Option B를 추천한다.**

이유는 지금 필요한 것이 단순 선택 버그 수정이 아니라 “노드/엣지 속성 상태를 먼저 안정화”하는 기반 정리이기 때문이다. Option B가 가장 작은 개념 수로 node/edge 공통 규칙을 만들 수 있고, 이후 `v2.0` 기능 추가의 선결 조건에도 맞다.

## Responsibilities / Boundaries

### `v1.5`에서 다룰 것
- graph inspector state를 단일 source of truth로 정의
- node/edge 선택 규칙 통일
- properties panel을 node/edge 공통 진입점으로 재구성
- edge metadata 편집 경로 추가
- validation/실행 상태/selection 상태의 시각 우선순위 규칙 고정
- 관련 테스트 기준과 문서화

### `v1.5`에서 다루지 않을 것
- SIP 엔진/실행 모델 변경
- 신규 SIP 기능 추가
- 고급 SIP ladder 시각화
- IF/SWITCH, LOOP 같은 신규 graph semantics 도입
- palette 대규모 리디자인

## Proposed Structure

### 1. Graph Inspector Model

`flow-editor-context`가 다음 개념을 직접 소유한다.

- `inspectorSelection`
  - `{ type: 'node', id: string }`
  - `{ type: 'edge', id: string }`
  - `null`
- `validationIssues`
  - 현재 `ValidationError[]`를 유지하되, `edgeId` 확장 가능 구조로 올린다.
- `updateNodeData(nodeId, patch)`
- `updateEdgeData(edgeId, patch)`

핵심은 `selectedNodeId`를 더 확장하는 것이 아니라, node와 edge를 같은 수준의 editable graph item으로 취급하는 것이다.

### 2. Properties Panel Entry

`PropertiesPanel`은 “선택된 노드가 있는가”가 아니라 “선택된 graph item이 무엇인가”를 기준으로 렌더링한다.

- node 선택 시:
  - 기존 `SipInstanceProperties`
  - 기존 `CommandProperties`
  - 기존 `EventProperties`
- edge 선택 시:
  - 새 `BranchEdgeProperties`
  - 최소 범위는 `branchType`, `condition` 편집
- 미선택 시:
  - empty state 유지

### 3. Visual State Priority

노드와 엣지 모두 아래 우선순위를 따른다.

1. 실행 중 상태
2. 실행 실패 상태
3. validation 오류 상태
4. 선택 상태
5. 기본 상태

현재 노드는 실행 상태와 validation을 즉석 합성하고, 엣지는 selection/branchType만 반영한다. `v1.5`에서는 이 규칙을 공통 helper 또는 view-model 계층으로 끌어올려 node/edge 모두 같은 판단을 하게 한다.

### 4. Edge Editing Boundary

현재 branch edge는 사실상 hidden domain object다.

- 생성 시 기본값: `branchType: 'success'`
- 표시 시: label 또는 failure dash
- 편집 UI: 없음

`v1.5`에서는 branch edge를 최소한 다음 속성까지는 사용자 편집 가능 대상으로 승격한다.

- `branchType: success | failure`
- `condition?: string`

단, edge 종류를 늘리지는 않는다. `v1.5`의 목표는 새로운 edge semantics 발명이 아니라 기존 branch edge를 안정적인 편집 객체로 다루는 것이다.

## Data / Control Flow

### Selection Flow
1. 사용자가 node 또는 edge를 클릭한다.
2. `Canvas`는 XYFlow selection event를 받는다.
3. flow editor controller는 이를 `inspectorSelection` 하나로 정규화한다.
4. `PropertiesPanel`, toolbar delete action, keyboard selection helper가 동일 selection을 사용한다.

### Property Update Flow
1. form은 selected graph item snapshot을 읽는다.
2. field change는 `updateNodeData` 또는 `updateEdgeData` 하나로 들어간다.
3. flow state가 갱신되면 dirty/undo/history도 같은 기준으로 기록된다.
4. validation은 갱신된 graph 전체에 대해 다시 계산된다.

### Visual State Flow
1. execution store는 runtime node state와 edge animation을 제공한다.
2. flow editor는 validation/selection state를 제공한다.
3. node shell / branch edge는 공통 우선순위 규칙으로 최종 style token을 계산한다.

## Failure Modes

- node 선택과 edge 선택이 동시에 살아 있는 split-brain 상태
  - 대응: inspector selection은 하나만 허용한다.
- edge 선택은 되었지만 properties panel이 node empty state를 보여주는 상태
  - 대응: panel entry를 graph item discriminator 기반으로 바꾼다.
- validation이 node만 가리켜 edge 오류가 묻히는 상태
  - 대응: validation issue shape에 `edgeId` 경로를 허용한다.
- selection refactor 후 delete/copy/paste가 일부만 동작하는 상태
  - 대응: selection helper와 delete/copy hooks를 inspector model과 같이 정리한다.
- undo/redo가 edge property 편집을 structural change로 기록하지 않는 상태
  - 대응: `updateEdgeData`도 `updateNodeData`와 같은 history 진입점으로 처리한다.

## Verification

- `Canvas` selection tests:
  - node 클릭, edge 클릭, pane 클릭이 각각 올바른 inspector selection으로 정규화되는지 검증
- `PropertiesPanel` tests:
  - node/edge/empty state 렌더 경로 분리 검증
- `validation` tests:
  - edge-level issue shape 추가 시 기존 node validation이 깨지지 않는지 검증
- `frontend` build:
  - `npm --prefix frontend run build`

## Milestone Recommendation

`v1.5`를 다음 successor milestone로 두고, 최소 범위를 아래처럼 고정하는 것을 권장한다.

- Phase 20: graph inspector state 통합
- Phase 21: node/edge properties 안정화
- Phase 22: visual state + validation 정렬

이 3개 phase가 끝난 뒤에야 `v2.0`의 IF/SWITCH, LOOP, SIP ladder 고도화를 얹는 것이 안전하다.

## Docs to Update
- `docs/project/overview.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `docs/product-specs/active/v1.4-core-call-stability.md`
- future: `docs/product-specs/active/v1.5-node-edge-stability.md`
- future: `docs/exec-plans/active/YYYY-MM-DD-v1-5-node-edge-stability.md`
