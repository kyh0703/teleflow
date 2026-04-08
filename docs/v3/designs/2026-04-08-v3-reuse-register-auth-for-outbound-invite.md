---
feature: reuse-register-auth-for-outbound-invite
status: plan_ready
created_at: 2026-04-08T22:53:21+09:00
---

# Reuse Register Auth For Outbound Invite

## Goal

- `register`가 켜진 SIP instance의 첫 outbound `INVITE`가 `REGISTER`와 동일한 digest auth credential을 재사용해 `401/407` challenge를 끝까지 처리하게 만들어, register 직후 통화 시작이 즉시 실패하지 않게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
- Existing system facts:
  - `internal/engine/instance_manager.go`의 `managedRegisterTransaction.handleResponse`는 `REGISTER`에 대해서만 digest auth 재시도를 수행한다.
  - `internal/engine/executor.go`의 `executeMakeCall`은 `buildOutboundInviteOptions`가 만든 `diago.InviteOptions`로 outbound `INVITE`를 보낸다.
  - 현재 `buildOutboundInviteOptions`는 `From`/`Contact` header만 채우고 `Username`/`Password`를 전달하지 않아, diago가 `INVITE`의 `401 Unauthorized` challenge를 digest auth로 재시도할 수 없다.
  - diago `v0.28.0`의 `InviteOptions`는 `Username`/`Password`를 지원하고, 값이 있으면 `INVITE`에서 `401/407` 응답 뒤 digest auth 재전송을 수행한다.
  - 실제 실행 로그에서도 `REGISTER -> 401 -> REGISTER -> 200` 뒤에 첫 `INVITE -> 401`에서 바로 실패하며 다음 단계가 중단된다.
- User brief:
  - Register가 켜져 있으면 register/auth 흐름이 끝나기 전에 다음 단계로 넘어가면 안 되고, 현재는 nonce 처리 없이 바로 invite가 실패한다.

## Plan Handoff
### Scope for Planning
- register-enabled instance의 outbound `INVITE` option builder가 register auth 설정을 digest auth credential로 넘기도록 수정한다.
- register auth가 꺼진 instance나 credential이 비어 있는 경로는 기존 동작을 유지한다.
- 회귀를 막기 위해 option builder 테스트와 outbound auth 재시도 동작을 검증하는 backend 테스트를 추가한다.

### Success Criteria
- `registerAuth`가 켜진 instance의 outbound `INVITE`는 `401/407` challenge 이후 digest auth를 붙여 재시도할 수 있는 `Username`/`Password`를 가진다.
- register-enabled call scenario가 첫 `INVITE 401`에서 즉시 실패하지 않고, auth challenge를 거친 뒤 다음 SIP 응답까지 진행한다.
- `registerAuth`가 꺼진 경로와 기존 `From`/`Contact` header 구성은 그대로 유지된다.
- backend regression test가 auth-enabled / auth-disabled 경로를 모두 검증한다.

### Non-Goals
- register lifecycle 전체를 별도 state machine으로 재설계하는 작업
- action scheduler나 start node 실행 순서를 전면 변경하는 작업
- PBX vendor별 auth policy 차이를 모두 흡수하는 일반화 작업
- frontend execution log 표현 변경

### Open Questions
- 없음. 현재 slice는 outbound `INVITE`가 register credential을 재사용하도록 닫을 수 있다.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `go test ./internal/engine -run 'TestBuildOutboundInviteOptions|TestExecuteMakeCall' -count=1`
- `manual: registerAuth가 필요한 local SIP scenario에서 REGISTER 200 직후 첫 INVITE가 401 이후 auth 재시도로 이어지고 더 이상 즉시 실패하지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/executor_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
- Likely sequential dependencies:
  - invite option builder에서 auth credential 계약을 먼저 고정한 뒤, 그 계약을 사용하는 executor 경로 테스트를 붙이는 순서가 안전하다.
