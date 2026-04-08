---
feature: track-register-messages-in-execution-log
status: plan_ready
created_at: 2026-04-08T14:02:01+09:00
---

# Track Register Messages In Execution Log

## Goal

- register가 켜진 SIP instance의 실행 경로에서 `REGISTER`/`UNREGISTER` lifecycle을 execution log와 timeline에서 추적 가능하게 만들어, registration 관련 문제를 로그만으로 진단할 수 있게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v1/completed/2026-03-23-backend-log-bridge.md`
  - `docs/v2/completed/sip-instance-unregister-digest-auth.md`
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
  - `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
- Existing system facts:
  - backend는 이미 `scenario:action-log` payload에 `scenarioName`, `instanceLabel`, `source`, `sipMessage`를 실어 execution log와 timeline이 공통으로 소비한다.
  - `internal/engine/instance_manager.go`의 SIP trace 필터는 현재 `INVITE`, `ACK`, `BYE` 등 통화 중심 method만 허용하고 `REGISTER`는 제외한다.
  - `internal/engine/engine.go`는 시작 시점에 `Registering DN ...`, 성공 시점에 `Registered DN ...` 정도의 coarse action log만 남기고, auth challenge/refresh/unregister/cleanup 실패는 structured visibility가 약하다.
  - `Cleanup()`은 unregister 에러를 반환하지 않고 삼키기 때문에, 현재 UI에서는 unregister가 아예 안 간 것인지 실패한 것인지 구분이 어렵다.
  - frontend execution log/timeline은 `REGISTER` request/response payload 자체는 렌더링할 수 있지만, register 전용 흐름이 들어오기 시작하면 상태 문구와 메타 표현을 조금 다듬는 편이 안전하다.
- User brief:
  - `register` 관련 메시지도 우리가 추적하면 좋겠고, 어떤 방식으로 추적할지 정의하고 싶다.

## Plan Handoff
### Scope for Planning
- 기존 `scenario:action-log` 계약을 재사용해서 register 경로의 on-wire SIP `REGISTER`/response와 lifecycle action log를 함께 surface한다.
- backend에서 initial register, auth challenge 이후 재시도 결과, keepalive/qualify loop 실패, cleanup unregister 시도/성공/실패를 최소한의 로그 이벤트로 남긴다.
- `REGISTER` trace가 execution surfaces에 들어왔을 때 frontend execution log/timeline이 읽기 어렵거나 통화 상태처럼 오해되지 않도록 최소 보정한다.
- cleanup 동작이나 registration semantics 자체는 바꾸지 않고, 이번 slice는 "안 보이던 register 경로를 보이게 만드는 것"에 집중한다.

### Success Criteria
- register-enabled scenario를 실행하면 execution log에서 `REGISTER` request/response와 관련 lifecycle 메시지를 scenario/instance label과 함께 확인할 수 있다.
- `401/407` challenge, `200 OK`, register refresh failure, cleanup unregister failure/성공 여부가 로그로 드러나 register path가 더 이상 침묵하지 않는다.
- 기존 INVITE 중심 SIP timeline/log 동작은 유지되고, register trace 유입으로 rendering regression이 생기지 않는다.
- backend와 frontend 테스트가 register message visibility 계약을 검증한다.

### Non-Goals
- register auth, retry interval, unregister semantics 자체를 새로 설계하거나 변경하는 작업
- raw SIP 전문을 그대로 보여주는 protocol inspector 추가
- PBX vendor별 register 호환성 문제를 한 번에 해결하는 작업
- SIP settings/builder UI에 새 입력 필드를 추가하는 작업

### Open Questions
- 없음. 이 slice는 register 경로 visibility를 기존 execution surfaces에 태우는 방향으로 닫을 수 있다.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-log.test.tsx src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: register/auth가 필요한 SIP instance를 실행 후 stop 했을 때 execution log에 REGISTER -> 401/407 -> REGISTER -> 200 및 unregister 성공/실패 흔적이 남는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/events.go`, `internal/engine/engine.go`, `internal/engine/instance_manager.go`, `internal/engine/register_test.go`
  - `frontend/src/features/execution/components/execution-log.tsx`, `frontend/src/features/execution/components/execution-timeline.tsx`, 관련 execution tests
- Shared files to avoid touching in parallel:
  - `internal/engine/events.go`
  - `internal/engine/instance_manager.go`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - backend가 register trace/action log payload를 먼저 고정한 뒤 frontend 표시 보정을 맞추는 순서가 안전하다.
