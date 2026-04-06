---
feature: run-persists-dirty-flow-before-start
status: plan_ready
created_at: 2026-04-06T14:18:00+09:00
---

# Run Persists Dirty Flow Before Start

## Goal
- `/flow/:id`에서 시나리오를 실행할 때 현재 편집 중인 flowData가 dirty 상태면 먼저 저장해서, `INCOMING` 이벤트 timeout 같은 최신 편집값이 이전 저장본의 기본값 10초로 되돌아가지 않게 만든다.

## Context / Inputs
- Source docs:
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - backend `StartScenario`는 repository에 저장된 scenario `flow_data`를 다시 읽어서 실행한다.
  - canvas 내부 Run은 `saveNow()` 후 `startScenario()`를 호출한다.
  - 다른 실행 진입점은 현재 편집본 저장 없이 `startScenario()`를 바로 호출하는 경로가 있다.
  - `INCOMING` timeout parser/executor는 저장된 `data.timeout`이 있으면 그대로 사용하고, 값이 없을 때만 기본 10초를 쓴다.
- User brief:
  - `INCOMING` 이벤트 노드에서 timeout을 5000으로 줘도 실제로는 기본 10초처럼 동작하는지 확인하고 수정해달라.

## Plan Handoff
### Scope for Planning
- 실행 진입점별로 dirty flow 저장 여부를 점검한다.
- current scenario를 실행하는 경로와 scenario tree에서 실행하는 경로를 정리해, 실행 전에 최신 flow가 저장되도록 맞춘다.
- 재현 테스트를 추가해 최신 timeout 값이 run 전에 저장되는 계약을 고정한다.

### Success Criteria
- dirty 상태의 scenario에서 `INCOMING` timeout을 5000으로 바꾸고 실행하면 backend가 최신 저장본을 읽는다.
- `/flow/:id`의 실행 버튼과 scenario tree 실행 버튼이 모두 저장 누락 없이 동작한다.
- 관련 테스트가 dirty scenario run 전에 저장 호출을 검증한다.

### Non-Goals
- backend executor의 timeout 기본값 정책 자체를 바꾸지 않는다.
- `INCOMING` 외 이벤트별 timeout semantics를 재설계하지 않는다.
- autosave debounce 정책 전체를 손보지 않는다.

### Open Questions
- 없음. 현재 코드 경로만으로 저장 누락 원인이 확인된다.

### Suggested Validation
- `frontend` 관련 unit/component test로 run 경로에서 save가 먼저 호출되는지 검증
- 필요한 경우 backend regression test 없이 frontend 경로 검증으로 충분한지 확인
- 수동 확인: `/flow/:id`에서 timeout 수정 후 즉시 Run 했을 때 log에 5s 기준으로 동작하는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/` 실행 진입점
  - `frontend/src/features/scenario/` persistence hook 및 scenario tree
  - 관련 frontend tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - shared persistence hook if extracted/updated
- Likely sequential dependencies:
  - 저장 보장 방식 결정 후 실행 버튼 경로와 테스트를 같이 맞추는 순서가 안전하다.
