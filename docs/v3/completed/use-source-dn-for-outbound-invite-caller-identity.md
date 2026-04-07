# Use Source DN For Outbound Invite Caller Identity

## Goal
- `MakeCall` outbound INVITE의 caller identity가 library 기본값이 아니라 source SIP Instance DN으로 나가도록 구현하고, regression test와 수동 검증 기준까지 함께 고정한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-06-v3-use-source-dn-for-outbound-invite-caller-identity.md
- internal/engine/executor.go
- internal/engine/instance_manager.go
- internal/engine/instance_manager_test.go
- internal/engine/register_test.go

## Workspace
- Branch: feat/v3-source-dn-outbound-invite
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: source SIP Instance DN 기반 outbound INVITE caller identity helper를 추가하고 `MakeCall`에 연결한 뒤, `From`/`Contact` header 구성을 regression test로 고정한다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/executor.go
  - internal/engine/instance_manager.go
  - internal/engine/instance_manager_test.go
- Read Context:
  - docs/v3/designs/2026-04-06-v3-use-source-dn-for-outbound-invite-caller-identity.md
  - internal/engine/register_test.go
  - C:\Users\kyh0703\go\pkg\mod\github.com\emiago\diago@v0.27.0\diago.go
  - C:\Users\kyh0703\go\pkg\mod\github.com\emiago\diago@v0.27.0\dialog_client_session.go
- Checks:
  - go test ./internal/engine -run "TestBuildOutboundInviteOptions|TestResolveOutboundNumber" -count=1
  - manual: PBX 연결 상태에서 `4604 -> 4603` 발신 시 outbound INVITE `From`/`Contact` userpart가 `4604`인지 확인
  - manual: `GetDnIdByDigit(sipgo) Not Found` 로그가 재현되지 않는지 확인
- Parallel-safe: no

## Notes
- 이번 slice는 기본 SIP `From`/`Contact` identity만 source DN으로 맞춘다.
- `P-Asserted-Identity` 같은 vendor-specific header 확장은 포함하지 않는다.
