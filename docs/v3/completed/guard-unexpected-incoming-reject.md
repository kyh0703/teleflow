# Guard Unexpected Incoming Reject

## Goal
- PR `#76`의 inbound dialog lifetime fix 위에 defensive guard를 얹어, 이미 종료된 unexpected incoming dialog를 다시 reject하려다 warning을 남기는 경로를 줄이고 `forwardIncomingDialog`의 context handling을 더 일관되게 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-guard-unexpected-incoming-reject.md
- docs/v3/completed/keep-incoming-dialog-open-until-answer.md
- internal/engine/instance_manager.go
- internal/engine/executor.go
- internal/engine/instance_manager_test.go

## Workspace
- Branch: fix/v3-keep-incoming-dialog-open-until-answer
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: unexpected incoming reject goroutine이 already-ended dialog를 만나면 바로 빠지도록 최소 guard를 추가하고, `forwardIncomingDialog`가 dialog context를 한 번만 읽어 사용하도록 정리한다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/executor.go
  - internal/engine/instance_manager.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-guard-unexpected-incoming-reject.md
  - internal/engine/executor.go
  - internal/engine/instance_manager.go
- Checks:
  - go test ./internal/engine -run "TestForwardIncomingDialog|TestExecuteAnswer|TestAnswer" -count=1 -timeout 30s
- Parallel-safe: no

### Task T2
- Goal: defensive guard가 regression 없이 유지되는지 관련 테스트를 보강하고 `internal/engine` 검증을 다시 통과시킨다.
- Depends on:
  - T1
- Write Scope:
  - internal/engine/instance_manager_test.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-guard-unexpected-incoming-reject.md
  - internal/engine/instance_manager.go
  - internal/engine/executor.go
  - internal/engine/instance_manager_test.go
- Checks:
  - go test ./internal/engine -run "TestForwardIncomingDialog|TestExecuteAnswer|TestAnswer" -count=1 -timeout 30s
  - go test ./internal/engine -count=1
- Parallel-safe: no

## Notes
- root workspace에서는 design/plan만 갱신하고 구현은 linked worktree에서만 진행한다.
- branch는 기존 open PR `#76` head인 `fix/v3-keep-incoming-dialog-open-until-answer`를 재사용한다.
