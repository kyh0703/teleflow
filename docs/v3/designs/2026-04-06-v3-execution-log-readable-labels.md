---
feature: execution-log-readable-labels
status: plan_ready
created_at: 2026-04-06T14:25:00+09:00
---

# Execution Log Readable Labels

## Goal

- footer execution log에서 UUID 기반 `scenarioId`와 내부 `instanceId` 대신 사람이 바로 이해할 수 있는 scenario name과 SIP Number를 우선 표시해 어떤 로그가 어떤 실행 맥락인지 즉시 구분되게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v1/research/v1.4-core-call-stability/performance-ready-baseline.md`
- Existing system facts:
  - 현재 execution log row는 `instanceId`를 그대로 badge로 보여주고, binding 계층 일부 로그는 message 본문에 raw `scenarioId`를 직접 포함한다.
  - `Engine.StartScenario()`는 scenario repository에서 scenario를 load하고 runnable graph를 만든 뒤 action log를 emit하므로 scenario name과 instance DN을 실행 컨텍스트로 확보할 수 있다.
  - `ParseScenario()`는 SIP Instance별 `DN`을 `SipInstanceConfig`에 보존하고, execution graph는 instance ID별 chain config를 유지한다.
  - frontend execution log와 timeline은 `ActionLog` payload를 execution store를 통해 공통 소비한다.
- User brief:
  - 현재 Log는 `scenario_id`와 `SIP InstanceID` 위주로 보여서 어떤 로그가 어떤 시나리오와 어떤 SIP 인스턴스인지 즉시 파악하기 어렵다.
  - `ScenarioId` 대신 scenario명, `SIP InstanceID` 대신 Number로 보여지는 쪽이 맞다.

## Plan Handoff
### Scope for Planning
- backend execution/action log payload에 scenario name과 SIP Instance Number 기반 display label을 안정적으로 싣는다.
- scenario start/save/load/delete/rename처럼 binding 계층이 직접 만드는 로그 메시지에서도 raw scenario ID 대신 scenario name 위주로 표현을 바꾼다.
- frontend execution log는 instance badge를 raw `instanceId` 대신 display label 우선 표시로 바꾸고, 필요한 경우 fallback만 유지한다.
- timeline이 같은 payload를 소비한다면 lane/header도 같은 display label을 재사용해 일관성을 맞춘다.

### Success Criteria
- execution log에서 SIP action/action-log row의 instance 식별자는 UUID가 아니라 SIP Number 기준으로 읽힌다.
- scenario start/save 관련 로그 본문에서 raw scenario ID가 primary label로 노출되지 않는다.
- scenario name이나 instance number를 얻지 못하는 예외 경로에서는 기존 ID fallback이 유지돼 로그 자체가 비지 않는다.
- 관련 frontend/unit or backend tests와 빌드가 통과한다.

### Non-Goals
- scenario routing, scenario tree UX, 실행 제어 버튼 동작 변경
- SIP engine 실행 로직, call routing, registration 동작 변경
- log source badge 체계(`ACTION`, `BACKEND`, `LIB`) 재설계
- execution console 전체 레이아웃 개편

### Open Questions
- 없음. 이 slice는 기존 로그 계약에 사람이 읽는 label 필드와 메시지 표현만 보강하는 범위로 닫을 수 있다.

### Suggested Validation
- `go test ./internal/engine ./internal/binding`
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts`
- `cd frontend && npm run build`
- `manual: /flow/:id 에서 scenario 실행 후 execution log에 scenario명과 SIP Number가 raw ID보다 우선 노출되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/events.go`
  - `internal/engine/engine.go`
  - `internal/binding/engine_binding.go`
  - `internal/binding/scenario_binding.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - any shared execution tests that assert payload shape
- Likely sequential dependencies:
  - backend payload/message contract를 먼저 고정한 뒤 frontend rendering과 tests를 맞추는 순서가 가장 안전하다.
