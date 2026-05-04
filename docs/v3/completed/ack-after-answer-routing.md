# ACK After Answer Routing

## Goal

- Fix SIP dialog routing so the caller sends ACK through a routable PBX/source path after `200 OK`, preventing repeated `200 OK` and Release/Disconnected timeouts.

## References

- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-05-04-v3-ack-after-answer-routing.md`
- `internal/engine/instance_manager.go`
- `internal/engine/instance_manager_test.go`
- `internal/engine/executor.go`
- `internal/engine/executor_test.go`

## Workspace

- Branch: fix/v3-ack-after-answer-routing
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph

### Task T1
- Goal: Enable dialog contact rewrite for managed SIP instances and cover the routing contract with focused engine tests.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/executor_test.go`
- Read Context:
  - `docs/v3/designs/2026-05-04-v3-ack-after-answer-routing.md`
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
- Checks:
  - `go test ./internal/engine -run 'TestCreateInstances|TestAwaitOutboundInviteConnected|TestExecuteMakeCall|TestBuildRegisterClientRequest' -count=1`
  - `go test ./internal/engine -count=1`
  - manual: run 1000 -> 1001 Incoming -> Ringing -> Answer -> Release and confirm ACK appears after 200 OK and no repeated 200 OK loop occurs.
- Parallel-safe: no

## Notes

- Single sequential backend task. The likely fix is a transport/dialog routing flag and targeted tests.
