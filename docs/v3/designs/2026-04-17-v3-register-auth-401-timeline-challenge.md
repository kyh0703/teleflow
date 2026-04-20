---
feature: register-auth-401-timeline-challenge
status: plan_ready
created_at: 2026-04-17T16:55:00+09:00
---

# Register Auth 401 Timeline Challenge

## Goal

- execution timeline의 REGISTER auth flow에서 초기 `401 Unauthorized` challenge가 정상 nonce 획득 단계라면 실패처럼 보이지 않도록 표시를 보정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/timeline-separate-register-and-call-sections.md`
  - `docs/v3/completed/track-register-messages-in-execution-log.md`
- Existing system facts:
  - timeline register/call 분류와 status chip 계산은 `frontend/src/features/execution/components/execution-timeline.tsx`가 담당한다.
  - 현재 group status는 row label에 `4xx/5xx/6xx`가 하나라도 있으면 실패로 간주한다.
  - register auth가 켜진 REGISTER flow는 정상적으로 `REGISTER -> 401 Unauthorized -> REGISTER(with digest) -> 200 OK` 순서를 가질 수 있다.
  - 현재 구현은 이 중간 `401`을 최종 실패처럼 집계하고 red tone을 적용한다.
- User brief:
  - 인증 사용 시 `401`이 오는 것은 정상인데 timeline에서 에러처럼 보인다.
  - 이 `401`은 nonce 값을 받기 위한 challenge 단계로 읽히게 수정하고 싶다.

## Plan Handoff
### Scope for Planning
- register group 안에서 auth challenge로 해석 가능한 `401/407` response를 failure status 계산에서 제외한다.
- 같은 auth challenge row는 detail ladder에서도 error red 대신 normal/auth-progress tone으로 렌더링한다.
- execution timeline 테스트에 register auth challenge contract를 추가한다.

### Success Criteria
- `REGISTER -> 401 -> REGISTER -> 200` register group은 전체 status가 `401 Unauthorized` 실패 상태로 남지 않는다.
- auth challenge `401/407` row는 timeline에서 error flow처럼 보이지 않는다.
- 실제 최종 REGISTER failure(`401` 이후 retry 없음, `403`, `404`, `5xx` 등)는 여전히 failure로 표시된다.
- timeline component test와 frontend build가 통과한다.

### Non-Goals
- backend register/auth 처리나 SIP trace payload shape는 바꾸지 않는다.
- execution log 문자열 자체는 바꾸지 않는다.
- INVITE/call flow의 일반 `401/407` failure rendering은 이번 범위에 포함하지 않는다.

### Open Questions
- 없음. 현재 요청은 register auth challenge 시각화 보정으로 충분히 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: register auth enabled scenario의 timeline에서 401 challenge가 red failure badge로 보이지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - challenge 판단 helper와 status/color 규칙을 먼저 고정한 뒤 테스트 expectation을 갱신하는 순서가 안전하다.
