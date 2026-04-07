---
feature: use-source-dn-for-outbound-invite-caller-identity
status: plan_ready
created_at: 2026-04-06T18:05:00+09:00
---

# Use Source DN For Outbound Invite Caller Identity

## Goal

`MakeCall`이 PBX로 outbound INVITE를 보낼 때 caller identity가 library 기본값(`sipgo`)로 나가지 않고, source SIP Instance의 DN으로 `From`/`Contact` userpart가 구성되도록 맞춘다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `internal/engine/executor.go`의 `executeMakeCall`은 `instance.UA.Invite(..., diago.InviteOptions{})`를 그대로 호출해서 outbound INVITE caller headers를 명시적으로 설정하지 않는다.
  - `internal/engine/instance_manager.go`의 REGISTER request builder는 `From`/`Contact`에 `inst.Config.DN`을 사용한다.
  - `diago v0.27.0`의 `InviteOptions.Headers`로 custom SIP headers를 outbound INVITE에 주입할 수 있다.
- User brief:
  - outbound INVITE가 `From: "sipgo" <sip:sipgo@localhost>`로 나가서 PBX 쪽 `GetDnIdByDigit(sipgo)` lookup이 실패한다.
  - 기대 동작은 source SIP Instance 자신의 번호(예: `4604`)가 caller identity로 나가서 `4604 -> 4603` 발신이 정상 처리되는 것이다.

## Plan Handoff
### Scope for Planning
- source SIP Instance config에서 outbound caller identity headers를 만드는 최소 helper를 추가한다.
- `MakeCall` outbound INVITE가 source DN 기반 `From`/`Contact`를 사용하도록 `executeMakeCall` 경로를 갱신한다.
- helper 단위 regression test와 최소 manual verification 절차를 추가한다.

### Success Criteria
- 번호 기반 outbound `MakeCall`에서 INVITE `From` header의 userpart가 source SIP Instance DN으로 설정된다.
- 같은 INVITE의 `Contact` header userpart도 source SIP Instance DN으로 설정되어 REGISTER caller identity와 일관된다.
- DN은 source SIP Instance의 필수 값으로 간주하고, caller identity helper가 빈 DN을 허용하지 않도록 invariant를 테스트로 고정한다.
- manual 검증 시 `4604 -> 4603` 발신에서 PBX가 caller를 `sipgo`가 아니라 `4604`로 해석한다.

### Non-Goals
- SIP REGISTER/auth 정책 변경
- UI에서 caller ID를 별도 설정하는 기능 추가
- PBX vendor별 임의 header(`P-Asserted-Identity`, `Remote-Party-ID`) 확장

### Open Questions
- 없음. 이번 slice는 기본 SIP `From`/`Contact` identity를 source DN으로 맞추는 범위로 닫는다.

### Suggested Validation
- `go test ./internal/engine -run "TestBuildOutboundInviteOptions|TestResolveOutboundNumber" -count=1`
- manual: PBX 연결 상태에서 `4604 -> 4603` 발신 후 outbound INVITE의 `From`/`Contact` userpart가 `4604`인지 확인
- manual: 이전 실패 로그였던 `GetDnIdByDigit(sipgo) Not Found`가 재현되지 않는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/executor.go` 또는 `internal/engine/instance_manager.go`의 outbound INVITE helper
  - `internal/engine/*_test.go`의 regression test
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
- Likely sequential dependencies:
  - caller identity helper shape를 먼저 고정한 뒤 `MakeCall` 연결과 테스트를 붙여야 한다.
