---
feature: stop-button-resets-to-idle-after-stop
status: plan_ready
created_at: 2026-04-07T15:35:00+09:00
---

# Stop Button Resets To Idle After Stop

## Goal

- stop 버튼을 눌렀을 때 UI가 계속 running 상태에 머무르지 않고, 사용자가 즉시 초기 idle 상태로 돌아온 것을 확인할 수 있게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/stop-running-scenario.md`
- Existing system facts:
  - stop 이후 execution 상태는 React context가 아니라 `frontend/src/features/execution/store/execution-store.ts`의 zustand store가 관리한다.
  - `frontend/src/features/execution/hooks/use-engine-running-sync.ts`는 1초 polling으로 `IsRunning()` 결과를 store에 다시 반영한다.
  - execution toolbar, canvas, scenario tree의 stop action은 모두 `stopScenario()` 성공 직후 `syncEngineRunningState(false, null)`을 호출한다.
  - 기존 `stop-running-scenario` slice는 stop 성공 직후 optimistic reset 경로를 추가했지만, polling이 같은 시점에 다시 `running=true`를 반영하면 UI가 초기 상태로 안정적으로 내려오지 않을 수 있다.
  - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`는 builder 편집 상태용 context이고, stop 이후 실행 상태 제어의 source of truth는 아니다.
- User brief:
  - "stop버튼을 눌러도 초기로 안돌아가거든 이거 ctx로 제어하고있는거 맞아?"

## Plan Handoff
### Scope for Planning
- stop 직후 execution 상태를 누가 source of truth로 결정하는지 store/poll/event 경로를 정리한다.
- stop 성공 직후 idle reset이 polling이나 late event에 의해 다시 running으로 되돌아가지 않도록 최소 상태 제어를 추가한다.
- execution toolbar, canvas, scenario tree의 stop affordance가 같은 reset 규칙을 공유하도록 맞춘다.
- regression test를 추가해 stop 직후 UI가 idle 상태를 유지하는 경로를 고정한다.

### Success Criteria
- stop 버튼을 누르면 current scenario의 실행 UI가 즉시 idle 상태로 내려간다.
- stop 직후 polling 또는 늦게 도착한 backend 반영 때문에 running 상태가 다시 복구되지 않는다.
- execution toolbar, canvas toolbar, scenario tree가 같은 stop-after-success 상태 규칙을 사용한다.
- 관련 store/hook/component 테스트가 stop race를 재현하고 통과한다.

### Non-Goals
- backend `StopScenario()`의 cancellation/cleanup semantics 자체를 재설계하는 작업
- stop 이후 action log, sip log, timeline 초기화 정책 변경
- 새로운 `stopping` UX 단계나 spinner 추가

### Open Questions
- 없음. 이번 slice는 frontend 실행 상태 동기화 race 보정에 집중한다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
- `manual: /flow/:id 와 scenario tree에서 Run 후 Stop을 눌렀을 때 버튼과 status badge가 바로 idle로 돌아오고 다시 running으로 튀지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/hooks/use-engine-running-sync.ts`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/hooks/use-engine-running-sync.ts`
- Likely sequential dependencies:
  - stop 후 running 재동기화 규칙을 store/hook에서 먼저 고정한 뒤 각 stop button 컴포넌트와 테스트를 맞추는 순서가 안전하다.
