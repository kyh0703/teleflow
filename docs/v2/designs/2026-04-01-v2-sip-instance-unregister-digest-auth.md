---
feature: sip-instance-unregister-digest-auth
status: plan_ready
created_at: 2026-04-01T16:18:00+09:00
---

# SIP Instance Unregister Digest Auth

## Goal

- SIP Instance 종료 시 인증이 필요한 PBX에서도 실제 `UNREGISTER`가 전송되어 PBX 등록 상태가 해제되도록 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-01-v2-sip-instance-register-auth.md`
- Existing system facts:
  - `internal/engine/instance_manager.go`의 `Cleanup()`은 각 instance의 `registerTx.Unregister()`를 호출한 뒤 transaction/client를 닫고 instance map을 초기화한다.
  - 현재 `managedRegisterTransaction.Unregister()`는 첫 요청에서는 `Contact: *`와 `Expires: 0`을 붙인 unregister request를 만든다.
  - 하지만 `handleResponse()`가 401/407을 처리할 때 재시도 요청을 항상 `t.origin.Clone()`으로 다시 만들기 때문에, unregister가 인증을 요구받는 경우 digest 재시도는 원래 register request 형태로 되돌아간다.
  - 이 경로에서는 앱 내부 cleanup은 완료되어도 PBX는 여전히 registration이 살아 있다고 판단할 수 있다.
- User brief:
  - 플로우 종료 후에도 PBX의 register 상태가 `true`로 남아 있어 unregister 메시지가 실제로 가지 않는 것처럼 보인다.

## Plan Handoff
### Scope for Planning
- register transaction의 응답 처리 경로에서 unregister request가 401/407 이후에도 unregister 형태를 유지하도록 수정한다.
- 인증이 필요한 unregister 경로를 재현하는 backend 테스트를 추가하거나 갱신한다.
- cleanup 시 unregister 실패를 완전히 삼키고 있는 현재 동작이 진단 가능한지 함께 점검하되, 이번 slice는 실제 unregister request semantics 보정에 집중한다.

### Success Criteria
- 인증이 필요 없는 PBX와 인증이 필요한 PBX 모두에서 cleanup 시 unregister request가 `Contact: *`, `Expires: 0` semantics를 유지한다.
- 401/407 challenge 이후 digest 재시도도 unregister request로 전송된다.
- 관련 backend 테스트가 추가되어 regression을 막는다.

### Non-Goals
- SIP registration 전체 아키텍처를 재설계하는 작업
- frontend 실행 상태 UI 변경
- PBX vendor별 특수 unregister 호환성까지 한 번에 해결하는 작업

### Open Questions
- cleanup에서 unregister 실패를 지금처럼 무시할지, 로그나 action event로 노출할지는 brief만으로 고정되지 않았다. 이번 slice에서는 request correctness를 우선한다.

### Suggested Validation
- `go test ./internal/engine -run TestManagedRegisterTransaction`
- `go test ./internal/engine`
- `manual: register auth가 필요한 SIP instance를 실행 후 종료했을 때 PBX registration 상태가 해제되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Likely sequential dependencies:
  - unregister 재시도 규칙을 먼저 고정한 뒤 테스트 fixture를 그 규칙에 맞춰 작성해야 한다.
