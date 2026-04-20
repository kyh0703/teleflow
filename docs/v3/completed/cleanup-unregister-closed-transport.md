# Cleanup Unregister Closed Transport

## Goal
- register-enabled scenario가 자연 종료될 때 cleanup unregister가 닫힌 transport를 재사용하지 않도록 completion path ordering을 수정하고 회귀 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-cleanup-unregister-closed-transport.md`
- `docs/v3/completed/surface-unregister-cleanup-failure.md`

## Workspace
- Branch: fix/v3-cleanup-unregister-closed-transport
- Base: main
- Isolation: required
- Created by: manual fix-bug fallback

## Task Graph
### Task T1
- Goal: scenario natural completion path에서 cleanup이 unregister보다 먼저 transport를 닫지 않도록 ordering을 수정한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/engine.go`
- Read Context:
  - `internal/engine/instance_manager.go`
  - `docs/v3/designs/2026-04-17-v3-cleanup-unregister-closed-transport.md`
- Checks:
  - `go test ./internal/engine -run 'TestStartScenario' -count=1`
- Parallel-safe: no

### Task T2
- Goal: cleanup unregister ordering contract를 regression test로 고정하고 기존 cleanup completion contract를 재검증한다.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/register_test.go`
  - 필요 시 `internal/engine/integration_test.go`
- Read Context:
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/integration_test.go`
- Checks:
  - `go test ./internal/engine -run 'TestStartScenario|TestIntegration_RegisterCleanup' -count=1`
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

## Notes
- `planning`과 `exec-plan` 커맨드가 현재 환경에 없어 scoped plan과 worktree 준비를 수동으로 진행한다.
