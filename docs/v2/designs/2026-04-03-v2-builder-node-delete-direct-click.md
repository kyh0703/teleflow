---
feature: builder-node-delete-direct-click
status: plan_ready
created_at: 2026-04-03T15:25:00+09:00
---

# Builder Node Delete Direct Click

## Goal

- scenario builder node header의 삭제 `X` 아이콘이 node 선택 여부와 관계없이 바로 클릭되어 해당 node를 삭제하도록 만든다.
- 사용자가 먼저 node를 선택해야만 삭제되는 현재 마찰을 줄이고, header action이 시각적 affordance와 실제 동작이 일치하도록 맞춘다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-02-v2-builder-node-delete-x-icon.md`
- Existing system facts:
  - 공용 삭제 버튼은 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`에 있다.
  - 현재 삭제 버튼은 `disabled={!selected}`로 막혀 있고, 클릭 핸들러도 `selected`가 아니면 즉시 return 한다.
  - `useDelete`는 선택된 요소를 지우는 API만 노출하므로, 특정 node를 직접 삭제하려면 flow editor 액션 계층을 따라가며 최소 변경 지점을 확인해야 한다.
- User brief:
  - node 제거 `X` 아이콘이 node를 먼저 선택해야만 동작한다.
  - 원인이 `z-index`나 XYFlow 좌표 인식 문제인지 확인하고, 실제로는 선택 상태 의존이라면 바로 클릭 삭제로 고친다.

## Plan Handoff
### Scope for Planning
- node header delete 버튼이 비선택 상태에서도 pointer event를 정상 수신하도록 현재 `disabled`/early return 조건을 제거하거나 대체한다.
- 기존 “selected elements 삭제” 흐름을 깨지 않으면서, header button에서는 현재 node id 기준의 직접 삭제 경로를 추가한다.
- 관련 Vitest를 갱신해 “선택되지 않은 node의 delete button 클릭으로 해당 node가 삭제된다” 회귀를 잠근다.

### Success Criteria
- node를 선택하지 않은 상태에서도 header `X` 버튼 클릭만으로 해당 node가 삭제된다.
- delete button은 다른 selection/delete shortcut 동작을 깨지 않는다.
- 원인이 CSS stacking이나 XYFlow hit test가 아니라 현재 selection gate였다는 점이 코드상으로 분명해진다.
- 관련 Vitest와 frontend build가 통과한다.

### Non-Goals
- delete confirmation modal 추가
- node header 레이아웃/스타일 재디자인
- keyboard delete shortcut 정책 변경
- edge delete affordance 동작 변경

### Open Questions
- 없음. 우선순위는 direct-click delete를 최소 변경으로 복구하는 것이다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/hooks/use-delete.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id` builder에서 선택되지 않은 node의 `X` 버튼을 눌렀을 때 즉시 삭제되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-delete.ts`
  - 관련 builder 테스트 파일
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/hooks/use-delete.ts`
  - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
- Likely sequential dependencies:
  - 직접 삭제용 action contract를 먼저 정한 뒤 component와 테스트를 함께 맞추는 순서가 안전하다.
