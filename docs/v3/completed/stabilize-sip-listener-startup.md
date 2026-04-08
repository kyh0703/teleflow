# Stabilize SIP Listener Startup

## Goal
- SIP listener startup이 실제 ready/error를 반영하게 만들고, cleanup listen-port regression test를 startup race 없이 안정적으로 통과시키는 backend slice를 구현한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-stabilize-sip-listener-startup.md`
- `docs/v3/completed/return-ui-to-idle-after-scenario-cleanup.md`
- `internal/engine/instance_manager.go`
- `internal/engine/instance_manager_test.go`

## Workspace
- Branch: fix/v3-stabilize-sip-listener-startup
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `StartServing()`을 ready-aware + startup error-propagating 계약으로 바꾸고, cleanup/startup regression tests를 그 계약에 맞춰 안정화한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/instance_manager.go`
  - `internal/engine/instance_manager_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-stabilize-sip-listener-startup.md`
  - `github.com/emiago/diago` serve behavior
- Checks:
  - `go test ./internal/engine -run "TestCleanup_ReleasesListenPort|TestStartServing" -count=1`
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

## Notes
- 실제 코드 수정은 linked worktree가 준비된 뒤 그 경로 안에서만 진행한다.
