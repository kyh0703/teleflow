# Answer No-SDP Invite With Local SDP

## Goal
- offerless inbound INVITE를 `Answer` command가 late-offer 방식으로 수용해서 `200 OK`에 local SDP를 실어 응답하고, 기존 SDP 포함 answer 흐름 회귀 없이 검증 가능한 상태로 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-answer-nosdp-invite-with-local-sdp.md
- internal/engine/executor.go
- internal/engine/executor_test.go
- internal/engine/integration_test.go

## Workspace
- Branch: feat/v3-answer-nosdp-invite
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `executeAnswer`가 INVITE body 유무에 따라 기존 offer-answer 경로와 no-SDP late-offer 경로를 최소 분기하도록 구현하고, 기존 에러/로그 처리와 콜백 동작을 안전하게 유지한다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/executor.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-answer-nosdp-invite-with-local-sdp.md
  - internal/engine/executor.go
  - internal/engine/instance_manager.go
- Checks:
  - go test ./internal/engine -run "TestExecuteAnswer|TestAnswer" -count=1
- Parallel-safe: no

### Task T2
- Goal: No-SDP inbound INVITE answer regression test를 추가하고 기존 SDP 포함 answer 경로가 계속 통과하는지 검증한다.
- Depends on:
  - T1
- Write Scope:
  - internal/engine/executor_test.go
  - internal/engine/integration_test.go
- Read Context:
  - docs/v3/designs/2026-04-07-v3-answer-nosdp-invite-with-local-sdp.md
  - internal/engine/executor.go
  - internal/engine/executor_test.go
  - internal/engine/integration_test.go
- Checks:
  - go test ./internal/engine -run "TestExecuteAnswer|TestAnswer" -count=1
  - go test ./internal/engine -count=1
- Parallel-safe: no

## Notes
- root workspace에서는 design/plan만 갱신하고, 실제 구현은 `exec-plan`이 준비한 linked worktree 안에서만 진행한다.
- `AnswerOptions`와 `AnswerLate` 사이 API 차이가 있으므로 콜백/후속 이벤트 동작을 깨지 않는 최소 연결 방식만 허용한다.
