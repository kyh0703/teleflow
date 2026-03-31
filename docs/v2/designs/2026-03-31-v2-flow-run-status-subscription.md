---
feature: flow-run-status-subscription
status: plan_ready
created_at: 2026-03-31T15:15:00+09:00
---

# Flow Run Status Subscription

## Goal

`/flow` 화면의 실행 버튼과 시나리오 목록이 동일한 실행 상태를 안정적으로 구독하도록 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - 실행 이벤트 구독은 `ExecutionToolbar` 내부 `useEffect`에만 있다.
  - 현재 `/flow` 화면은 `CanvasToolbar`를 사용하고 `ExecutionToolbar`는 렌더되지 않는다.
  - 그래서 실행 상태 store를 읽는 `Canvas`, `ScenarioTree`가 backend event를 놓칠 수 있다.
- User brief:
  - 실행 버튼 클릭 시 잘못된 상태/오류가 보이니 수정해 달라는 요청.

## Plan Handoff
### Scope for Planning
- `/flow` 화면 공통 상위 컴포넌트에서 execution event listening lifecycle을 관리한다.
- 기존 실행/중지 API 호출 로직은 유지한다.
- 상위 경계에서 구독이 시작/정리되는 테스트를 추가한다.

### Success Criteria
- `ScenarioBuilder` mount 시 execution event listening이 시작된다.
- `ScenarioBuilder` unmount 시 execution event listening이 정리된다.
- `Canvas`와 `ScenarioTree`가 같은 execution store 상태를 공유한다.

### Non-Goals
- backend 실행 모델 변경
- 새 실행 UX 추가
- runtime 에러 메시지 문구 재설계

### Open Questions
- 사용자가 본 구체적 토스트 문구는 아직 제공되지 않았다.
- 이번 수정은 현재 코드에서 확인 가능한 상태 동기화 결함을 우선 해결한다.

### Suggested Validation
- `vitest`로 `ScenarioBuilder` mount/unmount 시 `startListening`/`stopListening` 호출 검증
- 관련 프론트엔드 테스트 회귀 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
- Likely sequential dependencies:
  - 상위 구독 경계 추가 후 테스트 기대값 갱신
