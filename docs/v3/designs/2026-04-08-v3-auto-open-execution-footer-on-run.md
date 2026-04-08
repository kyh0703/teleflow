---
feature: auto-open-execution-footer-on-run
status: plan_ready
created_at: 2026-04-08T15:06:16+09:00
---

# Auto Open Execution Footer On Run

## Goal
- 실행 버튼을 눌렀을 때 footer console이 닫혀 있으면 자동으로 열어서, 사용자가 추가 클릭 없이 execution log를 실시간으로 바로 볼 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
  - `docs/v3/designs/2026-04-06-v3-run-persists-dirty-flow-before-start.md`
- Existing system facts:
  - `frontend/src/layouts/store/workspace-panel-store.ts`는 shared footer console의 `isConsoleOpen`과 `consoleTab` 상태를 이미 관리하고, `setConsoleOpen`/`setBottomTab` action을 제공한다.
  - `frontend/src/layouts/flow-console-panel.tsx`는 `consoleTab`이 `log`일 때 `ExecutionLog`, `timeline`일 때 `ExecutionTimeline`을 렌더링한다.
  - 현재 run 진입점인 `frontend/src/features/execution/components/execution-toolbar.tsx`, `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/components/scenario-tree.tsx`는 scenario 실행 전후 execution state만 갱신하고 footer console state는 건드리지 않는다.
  - workspace panel store는 persisted store라서 사용자가 footer를 닫아 둔 상태가 다음 상호작용에도 유지된다.
- User brief:
  - "실행버튼 누르면 푸터가 같이 떴으면 좋겠거든 로그를 실시간으로 확인할수있게 푸터가 닫힌상태에서 실행버튼 누르면 푸터 버튼을 다시 눌러서 확인하고 있거든"

## Plan Handoff
### Scope for Planning
- scenario 실행을 시작하는 모든 frontend 진입점에서 공통으로 footer console auto-open을 보장하는 최소 변경 경로를 정한다.
- auto-open이 발생할 때 footer는 열리고, tab은 `log`로 맞춰서 사용자가 execution log를 즉시 보게 한다.
- stop 동작이나 단순 scenario selection 같은 non-run 경로에는 영향을 주지 않도록 경계를 고정한다.
- 관련 frontend tests를 추가하거나 갱신해 실행 시작 시 footer auto-open 계약을 고정한다.

### Success Criteria
- footer console이 닫힌 상태에서 `/flow/:id` 상단 Run, canvas Run, scenario tree Run 중 아무 경로로 실행해도 footer가 즉시 열린다.
- auto-open된 footer는 `Timeline`이 아니라 `Log` tab을 보여 줘서 실시간 execution log를 바로 확인할 수 있다.
- Stop 또는 run이 아닌 다른 UI 조작은 footer를 강제로 열지 않는다.
- 관련 frontend tests와 build가 통과한다.

### Non-Goals
- execution log 내용, timeline 내용, footer visual design 자체 변경
- backend engine/event payload 변경
- scenario 실행 종료나 failure 시 footer를 자동으로 닫거나 다시 토글하는 정책 추가
- footer가 이미 열려 있을 때 panel size나 active tab을 별도로 재설계하는 작업

### Open Questions
- 없음. 이번 slice는 "run 시작 시 console을 열고 log를 보여 준다"는 최소 UX 계약만 추가한다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/components/execution-toolbar.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
- `cd frontend && npm run build`
- `manual: footer를 닫은 상태에서 /flow/:id 상단 Run, canvas Run, scenario tree Run을 눌렀을 때 footer가 즉시 열리고 Log tab이 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - 관련 component tests
- Shared files to avoid touching in parallel:
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - run entrypoint별 공통 helper가 생길 경우 그 helper 파일
- Likely sequential dependencies:
  - auto-open 규칙을 어떤 action/helper로 고정할지 먼저 정한 뒤, 각 run entrypoint와 tests에 같은 계약을 적용하는 순서가 안전하다.
