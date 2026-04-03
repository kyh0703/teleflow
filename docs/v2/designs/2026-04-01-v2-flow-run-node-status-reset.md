---
feature: flow-run-node-status-reset
status: plan_ready
created_at: 2026-04-01T16:35:00+09:00
---

# Flow Run Node Status Reset

## Goal

- `/flow` 화면에서 순차 실행을 관찰할 때, 한 번의 실행이 끝난 뒤 이전 run에서 남은 노드의 `Issue` 강조 상태가 계속 유지되지 않도록 정리한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-31-v2-flow-run-status-subscription.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`는 `failed` 또는 `error` 상태를 빨간 `Issue` 배지와 빨간 ring으로 렌더링한다.
  - `frontend/src/features/scenario/builder/components/canvas.tsx`는 run 시작 시 `reset()`을 호출하지만, 사용자가 기대하는 시점에 노드 상태가 기본 표시로 돌아오는지 보장하는 조건은 여기서 보이지 않는다.
  - 최근 `flow-run-status-subscription` 작업으로 `/flow` 화면 전체가 execution store 상태를 구독하게 되었기 때문에, 남아 있는 node state가 있으면 캔버스 노드가 그대로 강조될 수 있다.
  - 사용자는 순차 실행 흐름을 보고 싶어 하고, `Incoming` 노드가 끝난 뒤 빨간색 `Issue` 상태로 남아 있는 현재 표시를 버그로 인식하고 있다.
- User brief:
  - 실행이 순차적으로 진행되는 모습을 보고 싶다.
  - `Incoming`이 끝난 뒤 노드가 빨간색 `Issue`로 남는다.
  - 실행이 끝나면 원래 모습으로 돌아가야 하는 것 아니냐는 피드백이다.

## Plan Handoff
### Scope for Planning
- execution store와 `/flow` 캔버스 사이에서 노드 상태가 언제 유지되고 언제 초기화되어야 하는지 현재 동작을 추적한다.
- run 종료, stop, 또는 새 run 시작 이후에도 이전 실패/이슈 상태가 남아 보이는 조건을 제거한다.
- "실행 중에는 상태가 보이고, 실행이 끝나면 기본 표시로 복귀"라는 UX를 깨지 않도록 관련 테스트를 추가하거나 갱신한다.

### Success Criteria
- 사용자가 시나리오 실행 중에는 현재 진행 중이거나 실패한 노드 상태를 볼 수 있다.
- 실행이 종료된 뒤에는 이전 run의 `Issue` 배지와 빨간 강조가 계속 남지 않고 기본 노드 스타일로 복귀한다.
- 새 run 시작 전 수동 새로고침 없이도 `/flow` 캔버스가 일관된 초기 상태에서 다시 실행된다.
- 관련 frontend 테스트가 추가되거나 갱신되어 상태 초기화 시점을 검증한다.

### Non-Goals
- backend executor의 이벤트 의미 자체를 재설계하는 작업
- 노드 상태 배지 문구나 색상 체계를 전면 수정하는 작업
- scenario tree, console, toolbar의 별도 UX 리디자인

### Open Questions
- 실행 완료 직후 즉시 초기화할지, 종료 결과를 잠깐 보여준 뒤 초기화할지는 현재 brief만으로 확정할 수 없다. 이번 slice에서는 사용자가 요구한 "원래 모습 복귀"를 우선 기준으로 판단한다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow 에서 SIP instance -> Incoming 순서 실행 후 run이 끝나면 Incoming 노드의 빨간 Issue 표시가 기본 상태로 복귀하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - 관련 frontend 테스트 파일
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
- Likely sequential dependencies:
  - 상태 초기화 정책을 execution store 기준으로 먼저 고정한 뒤, 캔버스 렌더링과 테스트를 그 기준에 맞춰 정리해야 한다.
