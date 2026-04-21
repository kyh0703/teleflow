# Release Disconnected Missing Repeated 200 OK

## Goal
- callee `Release` after answer must drive the caller `DISCONNECTED` event without timeout, and normal ACK handling must stop repeated final `200 OK` answer retransmissions.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-21-v3-release-disconnected-missing-repeated-200-ok.md`
- `docs/v3/designs/2026-04-07-v3-connected-event-after-ack.md`
- `docs/v3/designs/2026-04-10-v3-makecall-success-on-invite-send.md`
- `docs/v3/designs/2026-04-14-v3-answer-direct-200-ok-contract.md`

## Workspace
- Branch: fix/v3-release-disconnected-missing-repeated-200-ok
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: isolate the SIP lifecycle fault by adding focused coverage around answered inbound dialogs, ACK handling, release, and `DISCONNECTED` completion.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/executor_test.go`
  - `internal/engine/integration_test.go`
- Read Context:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
  - `internal/pkg/eventhandler/types.go`
  - `docs/v3/designs/2026-04-21-v3-release-disconnected-missing-repeated-200-ok.md`
- Checks:
  - go test ./internal/engine -run 'Disconnected|Release|Answer|Connected' -count=1
- Parallel-safe: no

### Task T2
- Goal: fix the responsible backend path so answer ACK/dialog state, release BYE handling, and `DISCONNECTED` event observation use the same established dialog lifecycle.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
  - supporting test updates in `internal/engine/executor_test.go` or `internal/engine/integration_test.go`
- Read Context:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
  - `internal/pkg/eventhandler/types.go`
  - `docs/v3/designs/2026-04-21-v3-release-disconnected-missing-repeated-200-ok.md`
- Checks:
  - go test ./internal/engine -run 'Disconnected|Release|Answer|Connected' -count=1
  - go test ./internal/engine -count=1
- Parallel-safe: no

### Task T3
- Goal: verify the user scenario contract and keep release logging honest when BYE or invite transaction cleanup fails.
- Depends on:
  - T2
- Write Scope:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/*_test.go`
- Read Context:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
  - `docs/v3/designs/2026-04-21-v3-release-disconnected-missing-repeated-200-ok.md`
- Checks:
  - go test ./internal/engine -count=1
  - manual: run 1000 -> 1001, Ringing, Answer, caller Connected, callee Timeout 5s, callee Release, caller Disconnected and confirm no Disconnected timeout or repeated post-ACK 200 OK timeline spam
- Parallel-safe: no

## Notes
- Treat repeated answer `200 OK` and missing `DISCONNECTED` as one SIP dialog lifecycle investigation until tests prove they are separate issues.
- Do not hide a real BYE failure by emitting a synthetic disconnect event. `DISCONNECTED` should correspond to dialog context completion or a real SIP termination event tied to the stored logical call id.
