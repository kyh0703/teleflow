---
feature: scenario-tree-selected-font-weight
status: plan_ready
created_at: 2026-04-14T14:25:00+09:00
---

# Scenario Tree Selected Font Weight

## Goal
- scenario tree에서 현재 선택된 시나리오 row의 이름을 더 굵게 보여 현재 선택 상태를 더 즉시 인지할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`가 current scenario row를 직접 렌더링한다.
  - 현재 row는 chevron marker와 기본 `font-medium`만 사용해 선택 상태의 텍스트 강조가 약하다.
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`가 scenario tree 상호작용 회귀를 이미 보유하고 있다.
- User brief:
  - 선택된 시나리오면 폰트를 좀 더 굵게 표기해달라는 요청.

## Plan Handoff
### Scope for Planning
- 선택된 scenario row label의 font weight를 한 단계 올린다.
- 현재 scenario 판별 기준과 클릭/실행/정렬 동작은 유지한다.
- component test에 선택 row typography 계약을 추가한다.

### Success Criteria
- 현재 선택된 scenario 이름은 비선택 row보다 더 굵은 font class를 가진다.
- 선택 표시 chevron, save-status dot, row interaction 동작은 그대로 유지된다.
- scenario tree 관련 component test와 frontend build가 통과한다.

### Non-Goals
- scenario tree row spacing, color, marker shape를 다시 디자인하지 않는다.
- selection source of truth나 routing 동작을 바꾸지 않는다.

### Open Questions
- 없음.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
- `cd frontend && npm run build`
- `manual: scenario tree에서 현재 선택된 시나리오 이름이 주변 row보다 더 굵게 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Likely sequential dependencies:
  - typography class 조정 후 같은 계약을 test로 고정하는 순서가 안전하다.
