---
feature: scenario-grouped-execution-timeline
status: plan_ready
created_at: 2026-04-09T15:33:14+09:00
---

# Scenario Grouped Execution Timeline

## Goal

- execution timeline이 call-id 기준의 단일 flat view에 머무르지 않고, 여러 scenario run이 생겨도 scenario별로 timeline을 나눠서 볼 수 있게 만든다.
- 사용자는 먼저 scenario run을 고르고, 그 안에서만 기존 call 목록과 SIP ladder를 확인할 수 있어야 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-09-v3-timeline-current-scenario-run.md`
  - `docs/v3/completed/timeline-current-scenario-run.md`
- Existing system facts:
  - `frontend/src/features/execution/store/execution-store.ts`는 timeline source를 `sipMessages: ActionLog[]` 단일 배열로 들고 있고, `scenario:started`가 오면 기존 `sipMessages`를 비운다.
  - `frontend/src/features/execution/components/execution-timeline.tsx`는 현재 `sipMessages` 전체를 `callId` 기준으로만 묶어서 왼쪽 `Calls` 목록과 오른쪽 ladder detail을 만든다.
  - `internal/engine/events.go`의 action log payload는 `scenarioName`을 싣고 있지만, `frontend/src/features/execution/types/execution.ts`의 `ActionLogEvent`/`ActionLog` 타입은 그 필드를 아직 받지 않는다.
  - `scenario:started` / `scenario:completed` 이벤트는 `scenarioId`만 싣기 때문에, frontend가 scenario run history를 보존하려면 start event를 run boundary로 삼고 현재 run bucket에 SIP trace를 쌓는 별도 store 구조가 필요하다.
- User brief:
  - "이게 시나리오가 여러개로 돌수있으니 시나리오별 Timeline을 보여주는게 맞지않나 싶네"

## Plan Handoff
### Scope for Planning
- execution timeline store를 flat `sipMessages` 하나가 아니라 최근 scenario run들의 bounded history로 바꾼다.
- 각 scenario run은 최소한 `scenarioId`, 표시용 label, 시작 시각, 종료 상태, 해당 run의 SIP messages를 가진다.
- timeline UI는 상단 또는 좌측의 scenario run selector를 추가해 사용자가 scenario별 timeline view를 전환할 수 있게 하고, 선택된 run 안에서는 기존 call-id grouping과 ladder visualization을 그대로 재사용한다.
- 새 scenario run이 시작되면 selector는 자동으로 그 run으로 이동하고, 이전 run history는 섞지 않고 별도 bucket으로 남긴다.
- 첫 slice는 앱 세션 동안의 in-memory run history만 다루고, persistence나 검색/filter UI는 넣지 않는다.
- regression test를 추가해 scenario A run 뒤 scenario B run이 생기면 timeline이 A/B를 각각 별도 scenario run으로 보여주고, 선택 전환 시 call 목록과 ladder가 해당 run 기준으로만 바뀌는 경로를 검증한다.

### Success Criteria
- scenario A를 실행한 뒤 scenario B를 실행하면 timeline이 더 이상 단일 flat call 목록으로 보이지 않고, A와 B를 구분하는 scenario run selection UI가 생긴다.
- 최신 scenario run이 기본 선택되며, 사용자가 이전 run을 선택하면 call 목록과 ladder detail이 그 run의 SIP messages만 반영한다.
- 선택된 run 안의 call 정렬, status pill, ladder row 표현은 현재 timeline 규칙을 유지한다.
- 현재 run이 여러 call-id를 만들더라도 기존처럼 call별 drill-down이 가능하다.
- `execution-store`와 `execution-timeline` 테스트가 scenario run history와 selection contract를 검증한다.

### Non-Goals
- execution log 탭까지 scenario별 browser로 재설계
- 앱 재시작 후에도 남는 영구 history 저장
- run 검색, pin, compare, export 같은 history management 기능
- SIP lane geometry, 색상, 화살표 스타일 같은 ladder 시각화 재설계

### Open Questions
- 없음. 첫 slice는 scenario run selector와 in-memory history 유지로 범위를 닫는다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: scenario A 실행 후 scenario B를 실행했을 때 selector에 두 run이 모두 보이고, B가 기본 선택되며 A를 다시 선택하면 A run의 call 목록과 ladder가 복원되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - store에서 scenario run history model과 selection default를 먼저 고정한 뒤, timeline UI와 regression test를 맞추는 순서가 안전하다.
