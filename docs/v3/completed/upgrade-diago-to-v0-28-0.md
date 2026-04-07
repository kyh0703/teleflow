# Upgrade Diago To v0.28.0

## Goal
- `github.com/emiago/diago`를 `v0.28.0`으로 올리고, 현재 SIP engine의 answer/hold/refer/register 경로가 회귀 없이 계속 동작하도록 맞춘다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-upgrade-diago-to-v0-28-0.md
- go.mod
- go.sum
- internal/engine/executor.go
- internal/engine/instance_manager.go
- internal/engine/executor_test.go
- internal/engine/instance_manager_test.go
- internal/engine/register_test.go

## Workspace
- Branch: feat/v3-upgrade-diago-v0-28-0
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `diago`를 `v0.28.0`으로 올리고, engine이 새 버전 기준으로 컴파일되도록 필요한 최소 호환 수정을 반영한다.
- Depends on:
  - none
- Write Scope:
  - go.mod
  - go.sum
  - internal/engine/executor.go
  - internal/engine/instance_manager.go
  - internal/engine/register_test.go
  - internal/engine/instance_manager_test.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-upgrade-diago-to-v0-28-0.md
  - go.mod
  - internal/engine/executor.go
  - internal/engine/instance_manager.go
  - internal/engine/register_test.go
  - internal/engine/instance_manager_test.go
- Checks:
  - go test ./internal/engine -run "TestExecuteAnswer|TestAnswer" -count=1 -timeout 20s
- Parallel-safe: no

### Task T2
- Goal: 업그레이드 이후 answer/hold/refer/register 관련 regression이 계속 통과하도록 테스트를 보강하거나 기대값을 최소 수정으로 맞춘다.
- Depends on:
  - T1
- Write Scope:
  - internal/engine/executor_test.go
  - internal/engine/integration_test.go
  - internal/engine/register_test.go
  - internal/engine/instance_manager_test.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-upgrade-diago-to-v0-28-0.md
  - internal/engine/executor.go
  - internal/engine/executor_test.go
  - internal/engine/integration_test.go
  - internal/engine/register_test.go
  - internal/engine/instance_manager_test.go
- Checks:
  - go test ./internal/engine -run "TestExecuteAnswer|TestAnswer" -count=1 -timeout 20s
  - go test ./internal/engine -count=1
- Parallel-safe: no

## Notes
- root workspace에서는 design/plan만 갱신하고, 실제 구현은 `exec-plan`이 준비한 linked worktree 안에서만 진행한다.
- `diago v0.28.0`에서도 `AnswerLate()` callback 제약이 그대로면 기존 shim을 유지하되, 새 버전에서 더 단순한 공식 API가 생겼으면 그쪽으로 전환한다.
