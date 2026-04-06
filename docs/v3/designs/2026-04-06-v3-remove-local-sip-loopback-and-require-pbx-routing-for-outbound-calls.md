---
feature: remove-local-sip-loopback-and-require-pbx-routing-for-outbound-calls
status: plan_ready
created_at: 2026-04-06T15:50:00+09:00
---

# Remove Local SIP Loopback And Require PBX Routing For Outbound Calls

## Goal

`MakeCall`과 번호 기반 발신 경로가 다른 local SIP Instance DN과 일치하더라도 앱 내부 loopback URI로 직통하지 않게 하고, PBX 경유만 허용한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 `internal/engine/instance_manager.go`의 `ResolveOutboundNumber`는 대상 번호가 local SIP Instance DN과 일치하면 `sip:<dn>@127.0.0.1:<port>`로 해석한다.
  - `README.md`와 `tools/local-sip-server/README.md`도 local DN 일치 시 PBX를 우회한다고 명시한다.
  - `internal/engine/integration_test.go`에는 localhost 다중 diago 인스턴스 loopback 충돌 때문에 2-party call 테스트가 skip 되어 있다.
- User brief:
  - "우리는 P2P로 붙는 형식은 없다고 보는게 맞아"
  - "그냥 삭제하자"
  - Polycom, Audiocodes 같은 단말처럼 PBX에 붙는 모델로 본다.

## Plan Handoff
### Scope for Planning
- backend outbound number resolution에서 local DN loopback special-case를 제거한다.
- `MakeCall`과 번호 기반 발신이 PBX host 기준 URI로만 해석되도록 맞춘다.
- local loopback 전제를 깔고 있는 테스트와 문서를 새 동작에 맞게 갱신한다.

### Success Criteria
- `MakeCall(number=<other-local-dn>)`가 더 이상 `127.0.0.1:<instance-port>`로 해석되지 않는다.
- source SIP instance에 `PBXHost`가 있으면 local DN이든 external number든 동일하게 PBX target URI로 해석된다.
- PBX host가 없으면 번호 기반 발신은 실패하고, 에러 메시지는 PBX 경로가 필요하다는 의미를 유지한다.
- README와 local test server 문서에서 local P2P/loopback 기대를 제거한다.

### Non-Goals
- SIP registration/auth 흐름 재설계
- PBX helper extension 자체의 기능 변경
- local direct-call을 선택적으로 되살리는 feature flag 추가

### Open Questions
- 없음. 이번 slice는 local loopback 제거로 닫는다.

### Suggested Validation
- `go test ./internal/engine -run "TestResolveOutboundNumber|TestResolveTarget|TestIntegration_TwoPartyCall"`
- 필요하면 localhost 충돌로 skip 되는 통합 테스트는 유지하되, skip reason과 단위 테스트 기대값은 새 동작에 맞춘다.
- manual: 두 SIP Instance가 같은 PBX를 바라보는 상태에서 `4604 -> 4603` 발신 시 Request-URI가 PBX host로 향하고, callee는 PBX 경유 `INCOMING`을 받는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/instance_manager.go` + 관련 engine tests
  - `README.md` + `tools/local-sip-server/README.md`
- Shared files to avoid touching in parallel:
  - `internal/engine/instance_manager.go`
- Likely sequential dependencies:
  - resolver 규칙 변경 후 테스트/문서 기대값을 갱신해야 한다.
