# MakeCall Success On Invite Send

## Goal
- `MakeCall`과 `CONNECTED`의 책임을 분리해서, 발신 command는 INVITE 송신 성공을 의미하고 실제 연결 성립 확인은 `CONNECTED` event가 맡도록 맞춘다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-10-v3-makecall-success-on-invite-send.md`
- `docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md`
- `internal/engine/executor.go`
- `internal/engine/executor_test.go`
- `internal/engine/integration_test.go`

## Workspace
- Branch: feat/v3-makecall-success-on-invite-send
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: outbound INVITE 시작 경로를 분리해 `MakeCall`은 INVITE 송신 성공 시 완료되고, 실제 연결 성립은 기존 `CONNECTED` 흐름으로 남도록 executor를 조정한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/executor.go`
  - 필요 시 `internal/engine/instance_manager.go`
- Read Context:
  - `docs/v3/designs/2026-04-10-v3-makecall-success-on-invite-send.md`
  - `docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md`
  - `C:/Users/kyh0703/go/pkg/mod/github.com/emiago/diago@v0.28.0/diago.go`
  - `C:/Users/kyh0703/go/pkg/mod/github.com/emiago/diago@v0.28.0/dialog_client_session.go`
- Checks:
  - `go test ./internal/engine -count=1 -run 'TestExecuteMakeCall|TestExecuteConnected|TestIntegration_TwoPartyCall'`
- Parallel-safe: no

### Task T2
- Goal: 테스트를 갱신해서 `MakeCall` success와 `CONNECTED` success가 같은 시점으로 취급되지 않음을 고정한다.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/executor_test.go`
  - 필요 시 `internal/engine/integration_test.go`
- Read Context:
  - `internal/engine/executor.go`
  - 기존 `CONNECTED` 관련 테스트
- Checks:
  - `go test ./internal/engine -count=1 -run 'TestExecuteMakeCall|TestExecuteConnected|TestIntegration_TwoPartyCall'`
- Parallel-safe: no

## Notes
- 이번 slice는 semantics 분리에만 집중한다. post-INVITE setup failure를 위한 새 event나 UX는 후속 범위로 남긴다.
