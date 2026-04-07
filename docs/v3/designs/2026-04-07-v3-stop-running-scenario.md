---
feature: stop-running-scenario
status: plan_ready
created_at: 2026-04-07T15:03:02+09:00
---

# Stop Running Scenario

## Goal

- scenario를 시작한 뒤 stop control을 눌렀을 때 UI가 계속 running 상태에 머무르지 않고, `StopScenario()` 성공 직후 현재 실행 상태를 정리해서 사용자가 실제로 정지된 것을 바로 확인할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - backend `internal/engine/engine.go`에는 `StopScenario()`와 관련 integration test가 이미 있고, 엔진 차원 stop path는 기본적으로 존재한다.
  - frontend stop controls는 `frontend/src/features/execution/components/execution-toolbar.tsx`, `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/components/scenario-tree.tsx`에서 모두 `useEngineApi().stopScenario()`만 호출하고, 성공 직후 execution store를 직접 정리하지 않는다.
  - execution store는 `scenario:stopped` 이벤트 또는 `useEngineRunningSync` polling 결과에 의존해 running 상태를 푼다.
  - 이 구조 때문에 backend stop 호출이 성공해도 event/poll 반영 전까지 stop affordance가 남거나, 현재 화면에서 "정지가 안 된다"는 인상을 줄 수 있다.
- User brief:
  - "지금 시작하고 정지누르면 정지가 안되거든 확인좀 해줄래"

## Plan Handoff
### Scope for Planning
- execution store에 stop 성공 직후 실행 시각 상태만 정리하는 최소 action을 추가하거나 기존 action을 재사용할 수 있게 정리한다.
- execution toolbar, builder canvas toolbar, scenario tree row action이 `stopScenario()` 성공 직후 같은 방식으로 local running state를 정리하도록 맞춘다.
- 관련 component/store tests를 추가해 stop 성공 후 reset path가 빠지지 않도록 고정한다.

### Success Criteria
- 현재 실행 중인 시나리오에서 stop control을 누르면 `StopScenario()` 성공 직후 execution status와 active scenario binding이 풀린다.
- canvas toolbar, execution toolbar, scenario tree row action이 stop 성공 후 일관된 상태 정리 경로를 사용한다.
- 기존 `scenario:stopped` 이벤트나 polling이 늦게 도착해도 UI가 계속 running으로 남지 않는다.
- frontend regression tests가 stop path를 검증한다.

### Non-Goals
- backend `StopScenario()`의 cancellation/cleanup 알고리즘 자체를 전면 재설계하는 작업
- stop 이전 action log/sip log를 지우는 UX 변경
- 실행 상태에 별도의 `stopping` 단계나 spinner를 도입하는 작업

### Open Questions
- 없음. 이번 slice는 stop 성공 직후 UI 상태 정리를 일관되게 만드는 데만 집중한다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
- `go test ./internal/engine -run TestIntegration_StopScenario -count=1`
- `manual: /flow/:id 또는 scenario tree에서 Run 후 Stop을 눌렀을 때 버튼과 status badge가 바로 running 상태를 벗어나는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.test.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
- Likely sequential dependencies:
  - execution store에 stop-after-success 정리 API를 먼저 고정한 뒤 각 stop control 컴포넌트와 테스트를 맞추는 순서가 안전하다.
