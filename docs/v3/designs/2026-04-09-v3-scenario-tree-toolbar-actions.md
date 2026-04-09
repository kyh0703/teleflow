---
feature: scenario-tree-toolbar-actions
status: plan_ready
created_at: 2026-04-09T15:37:46+09:00
---

# Scenario Tree Toolbar Actions

## Goal

- scenario tree 상단의 `New Scenario` 풀폭 텍스트 버튼을 좌측 정렬의 아이콘 버튼으로 바꾸고, 같은 줄에 정렬 버튼을 추가해 목록 헤더를 더 compact한 action toolbar로 정리한다.
- 기존 새 시나리오 생성 흐름은 유지하면서, 사용자가 리스트를 최근 수정순과 이름순 사이에서 바로 전환할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/completed/scenario-create-button-color.md`
- Existing system facts:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`는 상단 header에서 `Plus + New Scenario` 풀폭 버튼을 직접 렌더링하고, 버튼 아래에 scenario rows를 보여준다.
  - `handleNewScenario()`는 modal 입력, dirty flow 저장, scenario 생성, 새 scenario route 이동까지 이미 닫혀 있어 이번 요청은 header action UI 변경과 정렬 상태 추가로 분리할 수 있다.
  - `internal/scenario/repository.go`의 `ListScenarios()`는 기본적으로 `updated_at DESC`로 정렬된 리스트를 반환하고, `ScenarioListItemDTO`는 `created_at` / `updated_at`를 frontend에 이미 노출한다.
  - `frontend/src/layouts/app-sidebar.tsx`와 `frontend/src/features/scenario/builder/components/activity-bar.tsx`에는 compact icon button 톤의 선례가 있다.
- User brief:
  - "new Scenario 이렇게 되어있는 부분을 아이콘형 새 시나리오 버튼으로 바꾸고 정렬 버튼도 있으면 좋겠다"

## Plan Handoff
### Scope for Planning
- `ScenarioTree` header를 단일 full-width CTA에서 좌측 액션 묶음으로 바꾼다.
- 새 시나리오 버튼은 텍스트 없이 icon-only button으로 바꾸되, tooltip/title/aria-label로 의미를 유지한다.
- 새 버튼 아이콘은 screenshot 의도와 맞게 `SquarePen` 계열의 "새로 작성" affordance를 사용한다.
- 정렬 버튼은 `ArrowUpDown` 계열 icon-only button으로 추가하고, 첫 slice에서는 `최근 수정순`과 `이름순` 두 가지 정렬 모드만 토글한다.
- 기본 정렬은 현재 동작과 동일한 `최근 수정순(updated_at desc)`으로 유지하고, `이름순`은 frontend에서 현재 목록을 client-side sort 해서 보여준다.
- 정렬 상태를 component local state로 두고 persistence, dropdown menu, 다중 정렬 기준은 넣지 않는다.
- `ScenarioTree` 테스트를 갱신해 header icon button 접근성 이름과 정렬 동작 회귀를 잡는다.

### Success Criteria
- scenario tree 상단에 좌측 정렬된 icon-only 새 시나리오 버튼이 보이고, 기존 modal 기반 생성 동작이 그대로 동작한다.
- 같은 header 줄에 정렬 버튼이 추가되고, 클릭 시 scenario 목록이 `최근 수정순`과 `이름순` 사이에서 전환된다.
- 기본 진입 시 목록 순서는 현재와 동일하게 최근 수정순이다.
- 정렬 전환이 scenario 선택, rename, delete, run 동작을 깨지 않는다.
- `scenario-tree` targeted test와 frontend build가 통과한다.

### Non-Goals
- scenario tree row 레이아웃이나 hover action 재디자인
- 정렬 기준 persistence
- 생성일순/수정일 오름차순 같은 추가 sort mode
- backend API나 repository 정렬 contract 변경

### Open Questions
- 없음. 첫 slice는 `최근 수정순 <-> 이름순` 토글로 범위를 닫는다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/scenario/components/scenario-tree.test.tsx`
- `cd frontend && npm run build`
- `manual: scenario tree header에 icon-only 새 시나리오 버튼과 정렬 버튼이 한 줄로 보이고, 정렬 버튼 클릭 시 목록이 최근 수정순과 이름순으로 전환되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Likely sequential dependencies:
  - header action markup와 sort state contract를 먼저 고정한 뒤, test expectation을 맞추는 순서가 안전하다.
