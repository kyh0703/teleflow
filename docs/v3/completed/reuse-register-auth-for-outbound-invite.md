# Reuse Register Auth For Outbound Invite

## Goal
- register-enabled SIP instance의 첫 outbound `INVITE`가 register auth credential을 재사용해 `401/407` challenge를 digest auth로 재시도하고, register 직후 call start가 즉시 실패하지 않도록 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-reuse-register-auth-for-outbound-invite.md`
- `internal/engine/executor.go`
- `internal/engine/instance_manager.go`
- `internal/engine/instance_manager_test.go`
- `internal/engine/executor_test.go`

## Workspace
- Branch: fix/v3-reuse-register-auth-for-outbound-invite
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: outbound invite option builder가 register auth 설정을 diago digest auth credential로 전달하고, auth-disabled 경로는 기존 동작을 유지하도록 backend contract를 고정한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-reuse-register-auth-for-outbound-invite.md`
  - `internal/engine/register_test.go`
- Checks:
  - `go test ./internal/engine -run 'TestBuildOutboundInviteOptions' -count=1`
- Parallel-safe: no

### Task T2
- Goal: `executeMakeCall` 경로가 auth-enabled outbound `INVITE`의 401 challenge를 즉시 실패로 끝내지 않도록 regression test를 추가하고 전체 engine backend 검증을 통과시킨다.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/executor_test.go`
  - `internal/engine/instance_manager_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-reuse-register-auth-for-outbound-invite.md`
  - `internal/engine/executor.go`
  - updated invite auth contract from T1
- Checks:
  - `go test ./internal/engine -run 'TestBuildOutboundInviteOptions|TestExecuteMakeCall' -count=1`
  - `go test ./internal/engine -count=1`
  - `manual: registerAuth가 필요한 scenario에서 REGISTER 뒤 첫 INVITE가 401 이후 auth 재시도로 이어지는지 확인`
- Parallel-safe: no

## Notes
- `docs/`는 primary repo root가 source of truth다.
- 실제 코드 수정은 linked worktree가 준비된 뒤 그 경로 안에서만 진행한다.
