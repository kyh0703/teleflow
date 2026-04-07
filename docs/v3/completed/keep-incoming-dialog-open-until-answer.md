# Keep Incoming Dialog Open Until Answer

## Goal
- inbound INVITE를 `INCOMING` 이벤트로 넘긴 뒤 `Answer` 노드가 처리할 때까지 dialog lifetime을 유지해서, no-SDP와 기존 SDP 포함 INVITE 모두 premature `480 Temporarly unavailable` 없이 answer 흐름으로 들어가도록 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-keep-incoming-dialog-open-until-answer.md
- docs/v3/completed/answer-nosdp-invite-with-local-sdp.md
- internal/engine/instance_manager.go
- internal/engine/executor.go
- internal/engine/executor_test.go
- internal/engine/instance_manager_test.go

## Workspace
- Branch: fix/v3-keep-incoming-dialog-open-until-answer
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: inbound dialog를 `diago.UA.Serve` callback 반환 전에 premature hangup하지 않도록 엔진 쪽 lifetime handoff를 구현하고, `executeIncoming`/`executeAnswer`에서 기존 node contract를 유지한 채 answer 또는 abort 시점에 release되게 만든다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/instance_manager.go
  - internal/engine/executor.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-keep-incoming-dialog-open-until-answer.md
  - internal/engine/instance_manager.go
  - internal/engine/executor.go
- Checks:
  - go test ./internal/engine -run "TestExecuteIncoming|TestExecuteAnswer|TestAnswer" -count=1 -timeout 30s
- Parallel-safe: no

### Task T2
- Goal: premature 480 regression과 no-SDP answer success 경로를 고정하는 테스트를 추가하고, cleanup/timeout에서도 lifetime release가 누수되지 않는지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - internal/engine/executor_test.go
  - internal/engine/instance_manager_test.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-keep-incoming-dialog-open-until-answer.md
  - internal/engine/instance_manager.go
  - internal/engine/executor.go
  - internal/engine/executor_test.go
  - internal/engine/instance_manager_test.go
- Checks:
  - go test ./internal/engine -run "TestExecuteIncoming|TestExecuteAnswer|TestAnswer" -count=1 -timeout 30s
  - go test ./internal/engine -count=1
- Parallel-safe: no

## Notes
- root workspace에서는 design/plan만 갱신하고, 실제 구현은 `exec-plan`이 준비한 linked worktree 안에서만 진행한다.
- 이번 범위는 no-SDP answer 로직 자체보다 inbound dialog lifetime fix가 핵심이다.
