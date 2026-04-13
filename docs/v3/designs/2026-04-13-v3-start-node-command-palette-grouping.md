---
feature: start-node-command-palette-grouping
status: plan_ready
created_at: 2026-04-13T16:01:29+09:00
---

# Start Node Command Palette Grouping

## Goal

- builder palette에서 `Start`를 별도 최상단 섹션으로 분리하지 않고 `Commands` 섹션 안에 함께 노출해, 노드 추가 진입점을 단순화한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
  - `docs/v3/designs/2026-04-13-v3-start-node-label-start.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`는 `Start`를 별도 섹션으로 먼저 렌더링한 뒤, 아래에 `Commands`와 `Events`를 나눈다.
  - palette drag payload는 `sipInstance`, `command-*`, `event-*` 문자열로 구분되고, canvas drop 처리도 그 payload를 기준으로 노드 타입을 생성한다.
  - 사용자 가시 명칭은 이미 `Start`로 줄였지만, palette 정보 구조상 여전히 command/event와 다른 그룹으로 보인다.
  - start node의 persisted/runtime 타입은 계속 `sipInstance`여야 하며, backend `StartNodes` 실행 모델과 직접 연결된다.
- User brief:
  - `Start Node가 위에 따로 빠져있는데 Command노드에 같이 넣어줘 구분할 필요없을것같아`

## Plan Handoff
### Scope for Planning
- palette에서 별도 `Start` 섹션과 그 사이 separator를 제거하고, `Commands` 섹션 안에 `Start` 항목을 함께 배치한다.
- `Start` palette item의 drag payload는 계속 `sipInstance`를 사용해 canvas drop/runtime contract를 유지한다.
- 필요 시 palette 테스트를 갱신해 섹션 구조와 drag payload contract를 함께 고정한다.

### Success Criteria
- `/flow` palette에서 `Start`가 별도 섹션 없이 `Commands` 안에 함께 보인다.
- `Start`를 drag 해서 추가하면 기존과 동일하게 `sipInstance` 노드가 생성된다.
- `Commands` 섹션 내 기존 command 항목 노출과 drag 동작은 회귀하지 않는다.
- 관련 frontend 테스트가 새 palette grouping을 고정한다.

### Non-Goals
- start node 자체를 command 타입으로 바꾸는 schema/runtime 변경
- start node canvas shell, properties, validation copy 전반을 다시 재설계하는 작업
- event 섹션 구조나 palette 전체 visual theme를 재정렬하는 작업

### Open Questions
- 없음. 이번 요청은 palette grouping 조정으로 닫을 수 있다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow palette에서 Start가 Commands 섹션 맨 위 근처에 함께 보이고 drag 추가가 기존처럼 동작하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - palette grouping and ordering: `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - palette contract assertions: `frontend/src/features/scenario/builder/components/node-palette.test.tsx`
  - drop compatibility guardrail if needed: `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
- Likely sequential dependencies:
  - 먼저 palette grouping을 바꾼 뒤, 그 구조를 기준으로 drag payload와 섹션 노출 테스트를 맞추는 순서가 안전하다.
