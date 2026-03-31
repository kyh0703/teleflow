---
feature: scenario-create-button-color
status: plan_ready
created_at: 2026-03-31T22:06:12+09:00
---

# Scenario Create Button Color

## Goal

- scenario tree 상단의 `New Scenario` 버튼이 현재 검은 primary 채움 대신 더 부드럽고 주변 UI와 어울리는 색상 톤을 사용하도록 조정한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-scenario-tree-active-indicator.md`
- Existing system facts:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`가 scenario tree header의 `New Scenario` 버튼을 직접 렌더링한다.
  - 해당 버튼은 현재 `bg-primary text-primary-foreground hover:bg-primary/90`를 사용해 다른 사이드바 계열 UI보다 더 무겁고 검게 보인다.
  - 버튼 동작은 `handleNewScenario`로 분리되어 있어 색상/스타일 변경은 생성 로직과 독립적으로 다룰 수 있다.
- User brief:
  - 새 시나리오를 만드는 버튼 색이 현재 검은 primary 느낌이라 마음에 들지 않는다.
  - 기존 기능은 유지한 채 버튼 색을 더 나은 방향으로 바꾸고 싶다.

## Plan Handoff
### Scope for Planning
- `ScenarioTree`의 `New Scenario` 버튼 스타일을 검은 filled primary에서 더 가벼운 accent/outline 계열로 조정한다.
- 버튼이 sidebar/surface 톤과 어울리도록 hover, border, text 색을 함께 정리한다.
- 관련 `ScenarioTree` 테스트에 버튼 스타일 회귀를 잡을 최소 assertion을 추가하거나 갱신한다.

### Success Criteria
- `New Scenario` 버튼이 더 이상 검은색 filled primary 버튼으로 보이지 않는다.
- 버튼은 여전히 상단에서 주요 CTA로 식별 가능하다.
- `New Scenario` 클릭 동작과 기존 시나리오 생성 흐름은 유지된다.
- 관련 Vitest와 frontend build가 통과한다.

### Non-Goals
- 새 시나리오 생성 modal 문구나 생성 로직 변경
- scenario tree row layout 또는 다른 action button의 색상 체계 재설계
- 전역 theme token 추가 또는 대규모 디자인 시스템 개편

### Open Questions
- 없음. 현재 요청은 단일 버튼의 시각 톤 조정으로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Likely sequential dependencies:
  - 컴포넌트 스타일 수정 후 테스트 assertion을 같은 흐름에서 맞추는 순차 작업이 안전하다.
