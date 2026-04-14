# Answer Direct 200 OK Contract

## Goal
- inbound `Answer` command가 standalone path에서 `180 Ringing` 없이 바로 `200 OK` answer response를 사용한다는 현재 contract를 regression test로 고정하고, 관련 검증으로 확인 가능하게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-answer-direct-200-ok-contract.md`
- `docs/v3/completed/answer-nosdp-invite-with-local-sdp.md`
- `docs/v3/completed/add-sip-respond-command.md`

## Workspace
- Branch: feat/v3-answer-direct-200-ok-contract
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: 현재 `Answer` path가 provisional `180 Ringing`을 선행하지 않고 직접 `200 OK`로 응답한다는 contract를 targeted regression test로 고정한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/executor_test.go`
  - 필요 시 최소 supporting helper만 같은 테스트 파일 안에서 수정
- Read Context:
  - `internal/engine/executor.go`
  - `docs/v3/designs/2026-04-14-v3-answer-direct-200-ok-contract.md`
  - `docs/v3/completed/add-sip-respond-command.md`
  - `docs/v3/completed/answer-nosdp-invite-with-local-sdp.md`
- Checks:
  - go test ./internal/engine -run 'TestExecuteAnswer|TestAnswer' -count=1
  - go test ./internal/engine -run 'TestExecuteAnswer_SendsDirect200WithoutPrior180|TestExecuteRinging' -count=1
  - manual: INCOMING -> Answer 단독 시나리오에서 180 없이 200 OK가 바로 보이는지 execution timeline 또는 SIP trace로 확인
- Parallel-safe: no

## Notes
- `Ringing` 또는 `Respond(180)`가 있을 때의 provisional response 흐름은 이번 범위에서 변경하지 않는다.
- 테스트는 `Answer`가 `200 OK`를 보낸다는 기존 보장 위에, 그 전에 `180 Ringing`이 없었다는 negative contract를 추가로 고정해야 한다.
