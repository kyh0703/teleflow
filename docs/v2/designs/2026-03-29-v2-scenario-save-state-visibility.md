---
feature: scenario-save-state-visibility
status: plan_ready
created_at: 2026-03-29T20:05:00+09:00
---

# Scenario Save State Visibility

## Goal

플로우 상단 저장 버튼과 좌측 시나리오 트리에서 저장 여부를 즉시 식별할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `scenario-store`는 현재 편집 세션 기준 `isDirty`와 `saveStatus`만 가진다.
  - 툴바 저장 버튼은 저장 가능 여부만 비활성화하고 저장 상태를 시각화하지 않는다.
  - 시나리오 트리는 현재 active/running 상태만 표시하고 저장 여부는 표시하지 않는다.
- User brief:
  - 저장되지 않은 상태면 저장 버튼 아이콘을 빨간 계열로,
  - 저장된 상태면 초록 계열로 보여주고,
  - 좌측 시나리오 트리에서도 시나리오별 저장 상태를 확인하고 싶다.
  - 이를 위해 시나리오 ID별 저장 상태를 가져야 한다.

## Plan Handoff
### Scope for Planning
- `scenario-store`를 scenario ID 기준 저장 상태 맵을 소유하도록 확장한다.
- 현재 라우트의 scenario ID 기준으로 dirty/save 상태 selector를 제공한다.
- Canvas toolbar 저장 버튼이 `saved`, `modified`, `saving` 상태를 색상과 tooltip으로 드러내게 만든다.
- Scenario tree 각 row에서 현재 세션에 알려진 시나리오별 저장 상태를 점 또는 아이콘 색상으로 표시한다.
- 관련 프런트엔드 테스트를 추가하거나 갱신한다.

### Success Criteria
- 현재 편집 중인 시나리오가 수정되면 저장 버튼 아이콘이 빨간 계열로 바뀐다.
- 저장이 완료되면 저장 버튼 아이콘이 초록 계열로 바뀐다.
- 저장 중에는 중간 상태를 별도로 표현해 사용자가 저장 진행 중임을 볼 수 있다.
- 시나리오 트리에서 현재 세션에 접근한 시나리오별 저장 상태를 구분할 수 있다.
- 기존 unsaved-changes guard 동작은 유지된다.

### Non-Goals
- 저장 상태를 백엔드나 파일 시스템에 영속 저장하지 않는다.
- 시나리오 목록 API 응답 구조를 바꾸지 않는다.
- 실행(run/stop) 상태 UX는 이번 작업 범위에 포함하지 않는다.

### Open Questions
- 없음. 저장 상태는 세션 범위의 프런트엔드 메모리 상태로 처리한다.

### Suggested Validation
- `scenario-store` selector/action 단위 테스트
- toolbar 색상/접근성 테스트
- scenario tree 저장 상태 렌더링 테스트
- 기존 저장/이동 guard 회귀 테스트
