# Answer 200 OK Delay

## Goal
- `Answer` 커맨드가 수신 직후 즉시 `200 OK`를 보내지 않고 짧은 고정 지연 뒤 응답하도록 만들어 실제 단말 기대와 맞는 수신 응답 흐름을 보장한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-02-v2-answer-200-ok-delay.md`

## Workspace
- Branch: feat/v2-answer-200-ok-delay
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `AnswerOptions()` 호출 직전에 고정 지연을 넣고, 2자 통화 회귀 테스트로 해당 동작을 고정한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/executor.go`
  - `internal/engine/integration_test.go`
- Read Context:
  - `docs/v2/designs/2026-04-02-v2-answer-200-ok-delay.md`
  - `internal/engine/executor.go`
- Checks:
  - `go test ./internal/engine -run '^(TestIntegration_TwoPartyCall|TestIntegration_V1_0_MakeCallAnswerRelease_Parse)$'`
  - `go test ./internal/engine`
- Parallel-safe: no

## Notes
- 변경은 backend 내부 구현으로 닫고, scenario schema나 frontend 설정 노출은 추가하지 않는다.
