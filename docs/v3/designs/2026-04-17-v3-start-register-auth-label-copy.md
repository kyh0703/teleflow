---
feature: start-register-auth-label-copy
status: plan_ready
created_at: 2026-04-17T23:15:00+09:00
---

# Start Register Auth Label Copy

## Goal

- Start 속성 패널의 register auth 입력 라벨을 `ID`/`PWD`에서 `아이디`/`패스워드`로 바꾼다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - register auth 입력 필드는 `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`에 하드코딩된 label로 렌더링된다.
  - 관련 frontend expectation은 `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`에 있다.
- User brief:
  - auth 필드 라벨을 `아이디`, `패스워드`로 바꾸고 싶다.

## Plan Handoff
### Scope for Planning
- auth ID/password 입력 라벨 copy를 요청한 한국어 용어로 바꾼다.
- 관련 테스트 query를 새 라벨 기준으로 갱신한다.

### Success Criteria
- auth ID 입력 라벨이 `아이디`로 표시된다.
- auth password 입력 라벨이 `패스워드`로 표시된다.
- 관련 frontend 테스트가 통과한다.

### Non-Goals
- auth 저장 모델, placeholder, validation, 동작은 바꾸지 않는다.
- 다른 패널이나 전역 i18n 구조는 건드리지 않는다.

### Open Questions
- 없음. 단일 panel copy patch로 범위가 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- `manual: Start 속성 패널에서 auth 라벨이 아이디/패스워드로 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Likely sequential dependencies:
  - 라벨 copy를 바꾼 뒤 테스트 query를 맞추는 순서가 안전하다.
