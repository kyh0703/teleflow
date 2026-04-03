# SIP Instance Unregister Digest Auth

## Goal
- 인증이 필요한 PBX에서도 시나리오 종료 cleanup이 실제 unregister request를 유지하도록 고쳐 PBX registration이 해제되는 vertical slice를 구현한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-sip-instance-unregister-digest-auth.md`
- `docs/v2/designs/2026-04-01-v2-sip-instance-register-auth.md`

## Workspace
- Branch: feat/v2-sip-instance-unregister-digest-auth
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: unregister request가 401/407 digest auth 이후에도 `Contact: *`와 `Expires: 0` semantics를 유지하도록 backend transaction retry 경로를 수정하고 회귀 테스트를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
- Read Context:
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager_test.go`
  - `docs/v2/designs/2026-04-01-v2-sip-instance-unregister-digest-auth.md`
- Checks:
  - `go test ./internal/engine -run TestManagedRegisterTransaction`
  - `go test ./internal/engine`
  - `manual: register auth가 필요한 SIP instance를 실행 후 종료했을 때 PBX registration 상태가 false로 내려가는지 확인`
- Parallel-safe: no

## Notes
- 현재 확인된 핵심 원인은 unregister 자체보다 challenge 이후 재시도 request가 원래 register request로 되돌아가는 점이다.
- cleanup에서 unregister 에러를 사용자에게 어떻게 노출할지는 이번 slice 범위 밖으로 둔다.
