---
feature: builder-handle-simplification
status: plan_ready
created_at: 2026-03-29T19:13:43+09:00
---

# Builder Handle Simplification

## Goal

- scenario builder에서 full-node `easy-connect` overlay를 제거하고 표준 side handle 구조로 되돌린다.
- `drag` / `connect` 모드 분리를 제거해서 이동과 연결이 같은 기본 interaction 안에서 동작하게 만든다.
- SIP Instance를 그래프 시작 노드로 유지하면서 handle 규칙을 단순하게 고정한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v1/completed/2026-03-23-easy-connect-node-handles.md`
  - `docs/v1/completed/2026-03-24-v1-5-link-mode-stabilization.md`
- Existing system facts:
  - 현재 builder는 `easy-connection` 기반 교차점 계산과 full-overlay handle을 사용한다.
  - `interactionMode` 상태와 toolbar toggle, `Space` 단축키로 drag/link 모드를 분리해 두었다.
  - `sipInstance`는 현재도 target 연결이 금지된 시작 노드다.
- User brief:
  - `easy-connection`을 제거하고 싶다.
  - SIP Instance는 왼쪽 handle 없이 오른쪽 handle만 유지하고 싶다.
  - 나머지 노드는 왼쪽 1개, 오른쪽 1개 handle 구조가 낫다.
  - drag mode / connect mode 분리는 UI 조작상 불편해서 일단 없애고 싶다.

## Plan Handoff

### Scope for Planning

- `easy-connect` overlay handle과 관련 geometry helper를 제거하거나 더 이상 사용하지 않게 정리한다.
- node shell을 explicit left/right handle 구조로 바꾼다.
- `sipInstance`는 source handle만 렌더하고, command/event는 target + source handle을 각각 1개씩 렌더한다.
- canvas, keybinding, toolbar, editor context에서 `interactionMode` 의존성을 제거한다.
- drag와 connect가 동시에 가능한 기본 XYFlow interaction으로 단순화한다.
- 관련 테스트와 문서를 현재 구조에 맞게 갱신한다.

### Success Criteria

- SIP Instance 노드는 오른쪽 source handle만 가진다.
- command/event 노드는 왼쪽 target handle 1개와 오른쪽 source handle 1개를 가진다.
- 사용자는 별도 모드 전환 없이 노드를 드래그하고 연결할 수 있다.
- toolbar와 keybinding에서 drag/link mode UI와 로직이 제거된다.
- `easy-connection` 경로가 제거되거나 더 이상 builder runtime에서 사용되지 않는다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- edge reconnect UX 추가
- 복수 source/target handle 지원
- node 카드 레이아웃 전면 재설계
- graph validation 정책 확장

### Open Questions

- 없음. 이번 범위는 기존 single in/out 제한을 유지한 단순화 patch로 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/canvas-toolbar.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
- `cd frontend && npm run build`
