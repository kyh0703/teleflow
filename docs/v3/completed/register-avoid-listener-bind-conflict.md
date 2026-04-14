# Register Avoid Listener Bind Conflict

## Goal
- register-enabled scenario start에서 listener가 이미 확보한 SIP port를 register client가 다시 bind하지 않도록 만들어 startup bind conflict를 제거하고, 그 계약을 Go 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-register-avoid-listener-bind-conflict.md`
- `docs/v3/designs/2026-04-08-v3-stabilize-sip-listener-startup.md`

## Workspace
- Branch: feat/v3-register-avoid-listener-bind-conflict
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: register client creation에서 listener port 재-bind를 유발하는 local connection forcing을 제거하거나 조정해 bind conflict 없이 register request를 보낼 수 있게 만든다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
- Read Context:
  - `docs/v3/designs/2026-04-14-v3-register-avoid-listener-bind-conflict.md`
  - `internal/engine/integration_test.go`
  - `internal/engine/instance_manager_test.go`
- Checks:
  - `go test ./internal/engine -run "TestBuildRegister|TestRegisterClientRequest|TestStartScenario_RegisterOnly" -count=1`
- Parallel-safe: no

### Task T2
- Goal: listener port 점유 상태에서도 register client send가 bind conflict 없이 진행된다는 regression test를 추가하고 기존 register request/contact 계약 회귀를 확인한다.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/register_test.go`
- Read Context:
  - `internal/engine/instance_manager.go`
  - `docs/v3/designs/2026-04-14-v3-register-avoid-listener-bind-conflict.md`
- Checks:
  - `go test ./internal/engine -run "TestBuildRegister|TestRegisterClientRequest|TestStartScenario_RegisterOnly" -count=1`
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

## Notes
- register request의 `Contact` header는 listener port를 계속 advertise해야 하므로, fix는 outbound connection binding 계약만 최소 범위로 바꾸는 방향이 우선이다.
