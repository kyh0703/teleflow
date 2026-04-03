---
feature: sip-instance-register-auth
status: plan_ready
created_at: 2026-04-01T16:05:00+09:00
---

# SIP Instance Register Auth

## Goal

- SIP Instance 프로퍼티의 Register 영역에 인증 사용 토글과 `ID` / `PWD` 입력값을 추가하고, REGISTER 인증 시나리오를 현재 엔진이 요구하는 Digest 흐름에 맞게 저장 모델과 실행 모델에 연결한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - https://blog.naver.com/cache798/130026849408
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`는 현재 Register on/off 스위치만 제공하고 인증 관련 입력은 없다.
  - `frontend/src/features/scenario/builder/types/scenario.ts`와 `internal/engine/graph.go`의 SIP Instance 데이터 모델에는 인증용 ID/PWD 필드가 없다.
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`는 SIP settings snapshot을 노드 data에 저장하지만 register auth 관련 필드는 다루지 않는다.
  - `internal/engine/instance_manager.go`는 `401 Unauthorized` 또는 `407 Proxy Authentication Required` 응답 시 `DoDigestAuth`로 재시도하는 흐름을 이미 가지고 있지만, `RegisterOptions.Password`를 채울 데이터가 없다.
  - 현재 REGISTER 요청은 registrar URI 대상으로 보내고, 인증 challenge 수신 후 Digest Authorization을 붙여 재REGISTER하는 구조다.
- User brief:
  - SIP Instance의 Register 라디오/영역에 인증 사용 토글을 추가하고 싶다.
  - 인증이 켜져 있으면 `ID`, `PWD`를 입력할 수 있어야 한다.
  - REGISTER 요청 순서는 외부 문서에서 설명한 인증 절차를 따라야 한다.

## Plan Handoff
### Scope for Planning
- SIP Instance properties UI에 `Register`, `인증 사용`, `ID`, `PWD` 입력을 추가하되 기존 레이아웃을 크게 바꾸지 않는다.
- SIP Instance 노드 데이터 모델, scenario 저장/로드, backend parse 단계에 register auth 필드를 추가한다.
- REGISTER 실행 시 인증이 켜진 경우에만 입력된 `ID` / `PWD`를 Digest auth 재시도에 사용하고, 인증이 꺼진 경우 현재 동작을 유지한다.
- 외부 문서의 핵심 순서를 기준으로 REGISTER 절차를 해석한다:
  - 1차 REGISTER
  - `401 Unauthorized` + `WWW-Authenticate: Digest ...`
  - `Authorization: Digest ...`를 포함한 2차 REGISTER
  - `200 OK`

### Success Criteria
- SIP Instance 프로퍼티 패널에서 Register가 켜진 상태일 때 인증 사용 토글이 보이고 조작 가능하다.
- 인증 사용이 켜지면 `ID`, `PWD` 입력 필드가 노출되고, 입력값이 scenario JSON에 저장/복원된다.
- backend가 해당 필드를 `SipInstanceConfig`로 읽어 REGISTER 인증 재시도 시 password를 전달한다.
- 인증 사용이 꺼진 경우 기존 REGISTER 동작과 비인증 시나리오가 깨지지 않는다.
- 관련 frontend/backend 테스트가 추가되거나 갱신되어 auth 필드 저장과 REGISTER 옵션 반영을 검증한다.

### Non-Goals
- SIP Basic auth 지원 추가
- REGISTER 외 다른 SIP 메서드의 인증 정책 변경
- SIP settings 전역 화면 구조 변경
- credential 암호화 저장 방식 도입

### Open Questions
- `ID`가 비어 있을 때 DN을 fallback으로 사용할지, 아니면 auth enabled 상태에서 필수 입력으로 막을지는 planning에서 명시적으로 결정해야 한다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- `go test ./internal/engine/...`
- `manual: /flow SIP Instance에서 Register on + 인증 사용 on 상태로 ID/PWD 입력 후 저장/재로드 시 값이 유지되는지 확인`
- `manual: 인증이 필요한 SIP 서버에 대해 REGISTER 시 401 challenge 후 Authorization이 붙은 재REGISTER로 200 OK까지 이어지는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `internal/engine/graph.go`
  - `internal/engine/instance_manager.go`
  - 관련 frontend/backend 테스트 파일
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `internal/engine/graph.go`
- Likely sequential dependencies:
  - auth 필드 이름을 먼저 고정한 뒤 frontend 저장 모델과 backend parse/register 옵션을 같은 키로 맞춰야 한다.
