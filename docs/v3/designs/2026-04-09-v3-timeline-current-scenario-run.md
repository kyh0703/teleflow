---
feature: timeline-current-scenario-run
status: plan_ready
created_at: 2026-04-09T14:53:48+09:00
---

# Timeline Current Scenario Run

## Goal

- execution timeline이 이전 scenario run의 SIP call group을 계속 누적하지 않고, 방금 실행한 scenario 기준의 현재 run만 바로 확인할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-08-v3-auto-open-execution-footer-on-run.md`
  - `docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md`
- Existing system facts:
  - `frontend/src/features/execution/store/execution-store.ts`는 `scenario:started`에서 `activeScenarioId`만 바꾸고, `scenario:completed`/`scenario:stopped`에서도 `sipMessages`와 `actionLogs`는 유지한다.
  - `frontend/src/features/execution/components/execution-timeline.tsx`는 store의 전체 `sipMessages`를 그대로 call-id별로 묶기 때문에, 여러 scenario run의 SIP trace가 하나의 Calls 목록에 섞인다.
  - current timeline은 call group 자체는 `latestTimestamp` 기준 내림차순으로 정렬하지만, 이전 run이 남아 있으면 "이번에 실행한 scenario의 call"만 빠르게 확인하기 어렵다.
  - 현재 `ActionLogEvent` payload에는 scenario별 SIP trace를 재분류할 수 있는 `scenarioId`/`runId`가 없고, frontend가 별도 run segmentation을 하지도 않는다.
- User brief:
  - timeline이 내가 방금 실행한 scenario 기준으로 보여야 하는데, 아래에 계속 누적돼서 최신 실행 기준으로 보기 어렵다.

## Plan Handoff
### Scope for Planning
- execution timeline이 새 scenario run 시작 시 이전 run의 SIP trace를 이어받지 않도록, `scenario:started`를 timeline run 경계로 사용한다.
- execution store에서 timeline source of truth인 `sipMessages`를 새 run 시작 시 비우고, `activeScenarioId`와 이후 SIP trace가 현재 run 기준으로 다시 쌓이게 만든다.
- timeline 컴포넌트의 selected call state가 새 run 시작 후 이전 call group을 유지하지 않고, 새 run의 최신 call로 자연스럽게 포커스되도록 고정한다.
- regression test를 추가해 scenario A 실행 후 scenario B를 시작하면 timeline Calls 목록이 A+B 혼합이 아니라 B run 기준으로 다시 시작되는 경로를 검증한다.

### Success Criteria
- scenario를 한 번 실행한 뒤 다른 scenario를 다시 실행하면 timeline Calls 목록에 이전 scenario run의 SIP call group이 남지 않는다.
- 새 run에서 발생한 여러 SIP call은 기존처럼 최신 call이 위에 오고, timeline detail은 현재 run의 최신 call로 맞춰진다.
- execution log history 정책은 이번 slice에서 바뀌지 않고, timeline visibility만 current run 기준으로 정리된다.
- `execution-store`와 `execution-timeline` 테스트가 새 run 시작 시 timeline source reset 계약을 검증한다.

### Non-Goals
- 과거 scenario run을 다시 선택해서 보는 history browser나 filter UI 추가
- backend action log payload에 `scenarioId` 또는 `runId`를 새로 싣는 계약 변경
- execution log 탭의 누적 정책 변경
- timeline lane 배치, SIP label formatting, status color 같은 기존 시각화 규칙 재설계

### Open Questions
- 없음. 현재 payload와 user complaint 기준으로는 "timeline을 current run 기준으로 다시 시작"하는 최소 수정이 우선이다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: scenario A 실행으로 timeline에 call이 쌓인 뒤 scenario B를 실행했을 때 Calls 목록이 B run 기준으로 다시 시작되고, 이전 run call이 남지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - store에서 새 run 시작 시 `sipMessages` reset 규칙을 먼저 고정한 뒤, timeline selection behavior와 regression test를 맞추는 순서가 안전하다.
