---
feature: separate-register-and-call-timeline-streams
status: plan_ready
created_at: 2026-04-17T23:59:00+09:00
---

# Separate Register and Call Timeline Streams

## Goal

- execution timeline에서 REGISTER 흐름과 CALL 흐름을 같은 SIP message 스트림으로 처리하지 않고, 수집 단계부터 분리해 register/call 표현이 서로 꼬이지 않게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/timeline-separate-register-and-call-sections.md`
  - `docs/v3/plans/register-auth-401-timeline-challenge.md`
- Existing system facts:
  - `frontend/src/features/execution/store/execution-store.ts`는 현재 모든 traced SIP message를 `sipMessages` 단일 배열에 넣는다.
  - `frontend/src/features/execution/components/execution-timeline.tsx`는 이 단일 배열을 소비해서 register/call group을 같은 모델 안에서 처리한다.
  - traced SIP response payload는 현재 request method 정보가 없어 frontend가 response가 `REGISTER`에 속하는지 `INVITE`에 속하는지 즉시 분류할 수 없다.
  - engine은 initial register를 수행한 뒤 `scenario:started`를 emit하고, frontend store는 `scenario:started`에서 timeline SIP buffer를 비운다.
- Bug brief:
  - Register 동작과 Call 동작에 들어오는 로그는 분리되어야 한다.
  - 지금처럼 한 흐름으로 표현하면 register/call이 서로 꼬일 수밖에 없다.
  - Register 영역에는 `1000`, `1001` 두 instance가 각각 보여야 한다.
- Reproduction:
  - register enabled SIP instance 두 개와 call flow가 섞인 시나리오를 실행한다.
  - Timeline에서 REGISTER와 call trace가 같은 store/group 모델을 공유하면서 일부 register trace가 누락되거나 call semantics로 렌더링된다.
- Expected vs Actual:
  - Expected: register trace는 instance 중심 register stream으로 분리되고, call trace는 call-id 중심 call stream으로 분리된다.
  - Actual: 둘 다 단일 `sipMessages` stream에 쌓여 register visibility, grouping, reset timing이 call 규칙과 충돌한다.
- Suspected Cause:
  - frontend store가 register/call timeline source를 분리하지 않는다.
  - backend traced response payload에 소속 method가 부족해 frontend가 response를 즉시 분류하기 어렵다.
  - `scenario:started` reset 시점이 initial register trace보다 늦다.
- Regression Risk:
  - execution timeline pairing/order/status 규칙이 call flow에서 깨질 수 있다.
  - register auth challenge와 unregister cleanup 표시가 분기 이후에도 그대로 유지돼야 한다.

## Plan Handoff
### Scope for Planning
- traced SIP response payload에 request method를 싣는다.
- execution store에 register/call timeline stream을 분리하고 run start reset timing을 보정한다.
- execution timeline은 register stream을 instance-based group으로, call stream을 call-id-based group으로 각각 렌더링한다.
- 관련 store/component/backend regression test를 갱신한다.

### Success Criteria
- register enabled instance `1000`, `1001`의 register activity가 call flow와 별개로 각각 노출된다.
- call timeline은 기존 call-id 중심 흐름을 유지한다.
- pre-start initial REGISTER trace가 `scenario:started` reset 때문에 사라지지 않는다.
- traced SIP response가 `REGISTER` 소속인지 frontend/store가 판별할 수 있다.
- 관련 test와 frontend build, Go test가 통과한다.

### Non-Goals
- execution log 탭 전체를 register/call 별도 탭으로 재설계하지 않는다.
- call ladder lane routing 전체를 다시 설계하지 않는다.
- backend register/auth SIP transaction 동작 자체를 바꾸지 않는다.

### Open Questions
- 없음. 이번 범위는 timeline source/model 분리와 run reset timing 보정으로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `rtk go test ./internal/engine/...`
- `manual: register enabled 1000/1001 + call scenario 실행 후 Timeline에서 Register와 Calls가 분리되고 1000/1001 register group이 각각 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/events.go`, `internal/engine/executor_test.go`
  - `frontend/src/features/execution/store/execution-store.ts`, `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`, `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/store/execution-store.ts`
- Likely sequential dependencies:
  - backend response method contract를 먼저 고정한 뒤 store 분기와 timeline grouping을 맞추는 순서가 안전하다.
