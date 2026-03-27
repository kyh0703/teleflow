# V1.5 Link Mode Stabilization Design

**Goal**
`v1.5`는 scenario builder의 node interaction을 `drag` / `link` 모드로 안정화하고, `link` 모드에서 노드 전체를 easy-connect hit area로 사용하는 연결 UX를 고정하는 마일스톤이다.

## Context / Inputs
- `docs/AGENTS.md`
- `docs/ARCHITECTURE.md`
- `docs/project/overview.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `docs/exec-plans/completed/2026-03-23-node-properties-selection-only.md`
- `docs/exec-plans/completed/2026-03-23-easy-connect-node-handles.md`
- `docs/exec-plans/completed/2026-03-24-v1-5-link-mode-stabilization.md`
- `frontend/src/features/scenario/builder/components/canvas.tsx`
- `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
- `frontend/src/features/scenario/builder/hooks/use-copy-paste.ts`

## Problem Statement

기존 builder interaction에는 다음 문제가 있었다.

1. 노드 이동과 연결 시도가 같은 제스처에 섞여 accidental connect가 발생했다.
2. easy-connect handle이 노드 일부에만 걸려 있어 큰 카드형 노드에서 연결 시작점이 일관되지 않았다.
3. keyboard/canvas/node shell이 각자 다른 interaction 가정을 가져서 사용성이 흔들렸다.

이 상태를 먼저 정리해야 이후 builder 작업을 하더라도 현재 캔버스 조작 경험이 다시 깨지지 않는다.

## Options Considered

### Option A: 기존 단일 interaction 모델 유지
- 기존 drag/connect 혼합 동작을 그대로 둔다.
- 개별 버그만 patch한다.

**장점**
- 변경량이 가장 작다.

**단점**
- accidental connect 문제가 계속 남는다.
- node shell hit area와 keyboard 동작을 일관되게 설명하기 어렵다.

### Option B: `drag` / `link` 모드를 분리하고 full-node overlay를 둔다
- `Space`로 interaction mode를 전환한다.
- `link` 모드에서는 노드 전체를 연결 hit area로 사용한다.
- canvas, keybinding, node shell을 같은 interaction mode에 묶는다.

**장점**
- 사용자 조작 의도가 분명해진다.
- easy-connect UX를 작은 handle이 아니라 카드 전체 기준으로 고정할 수 있다.
- copy/paste, delete, selection 같은 기존 node 중심 편집 흐름을 깨지 않고 연결 UX만 안정화할 수 있다.

**단점**
- canvas와 node shell 양쪽을 함께 수정해야 한다.
- mode indicator 같은 최소 UI가 추가로 필요하다.

### Option C: link 전용 toolbar 액션만 추가한다
- keyboard mode toggle 없이 UI 버튼으로만 connect 상태를 제어한다.

**장점**
- 키 바인딩 충돌 가능성이 적다.

**단점**
- 캔버스 조작성이 느려진다.
- 연결 작업이 잦은 builder 특성상 반복 비용이 크다.

### Recommended Option
- **Option B를 채택한다.**

이유는 현재 필요한 것이 복잡한 inspector 모델 추가가 아니라, 이미 구현된 builder를 쓰는 순간 가장 먼저 드러나는 interaction friction을 줄이는 것이기 때문이다. `drag` / `link` 분리는 개념 수를 적게 유지하면서도 node 이동과 edge 생성의 의도를 명확히 나눈다.

## Scope Decision

`v1.5`의 범위는 아래 항목까지만 고정한다.

- `drag` / `link` interaction mode
- `Space` 기반 mode toggle
- top-center mode indicator
- `link` 모드에서 full-node overlay handle
- 관련 keybinding / canvas / node shell / id helper 테스트 정렬

아래 항목은 현재 source of truth에서 제외한다.

- graph inspector state 통합
- edge metadata 편집 UI
- node/edge 공통 properties entry
- visual state + validation 정렬

즉, `v1.5`는 broader node/edge stability milestone이 아니라, 실제로 구현 완료된 link mode stabilization까지만 문서화한다.

## Responsibilities / Boundaries

### `v1.5`에서 다룬 것
- builder interaction mode를 `drag | link`로 분리
- `link` 모드에서 노드 전체를 연결 시작/종료 hit area로 처리
- mode indicator로 현재 상태를 시각적으로 노출
- keyboard, canvas, node shell의 interaction contract를 통일
- 기존 copy/paste와 selection 흐름이 node 중심 편집 모델에서 계속 동작하도록 유지

### `v1.5`에서 다루지 않은 것
- SIP 엔진/실행 모델 변경
- branch edge metadata 편집
- inspector state 재설계
- 신규 graph semantics

## Data / Control Flow

### Interaction Flow
1. 사용자가 `Space`를 누르면 interaction mode가 `drag`와 `link` 사이에서 전환된다.
2. `drag` 모드에서는 기존처럼 노드 선택/이동이 우선된다.
3. `link` 모드에서는 노드 전체 overlay handle이 source/target connect를 처리한다.
4. mode indicator는 현재 interaction mode를 상단 중앙에 표시한다.

### Compatibility Flow
1. 기존 node selection은 유지된다.
2. copy/cut/paste는 여전히 selected nodes 기준으로 동작한다.
3. 노드 간 edge는 paste 시 새 node id에 맞춰 재생성된다.

## Failure Modes

- editable input에서 `Space`가 먹혀 입력이 깨지는 상태
  - 대응: editable target에서는 mode toggle을 무시한다.
- `link` 모드에서 카드 본문이 overlay보다 pointer 우선권을 가져 연결이 안 되는 상태
  - 대응: overlay z-index와 pointer-events를 `link` 모드 기준으로 강제한다.
- mode 추가 후 기존 copy/paste 또는 delete가 깨지는 상태
  - 대응: keyboard interaction 변경은 기존 node 중심 편집 흐름을 유지하는 범위로 제한한다.

## Verification

- `npm --prefix frontend run build`
- targeted vitest:
  - `src/features/scenario/builder/components/canvas.test.tsx`
  - `src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `src/features/scenario/builder/hooks/use-key-binding.test.tsx`

## Result

`v1.5`는 아래 한 phase로 정리한다.

- Phase 20: link mode stabilization

이후 추가 builder 설계는 현재 문서 범위 밖이며, 본 문서에서는 successor milestone을 정의하지 않는다.

## Docs to Update
- `docs/project/overview.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `docs/ARCHITECTURE.md`
