# Remove Local SIP Loopback And Require PBX Routing For Outbound Calls

## Goal
- 번호 기반 outbound call이 다른 local SIP Instance DN과 일치해도 앱 내부 loopback으로 직통하지 않고, PBX 경유 해석만 사용하도록 맞춘다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-06-v3-remove-local-sip-loopback-and-require-pbx-routing-for-outbound-calls.md
- internal/engine/instance_manager.go
- internal/engine/instance_manager_test.go
- README.md
- tools/local-sip-server/README.md

## Workspace
- Branch: feat/v3-remove-local-sip-loopback
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: outbound number resolver에서 local DN loopback special-case를 제거하고, 새 PBX-only 규칙에 맞는 테스트와 문서를 함께 정리한다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/instance_manager.go
  - internal/engine/instance_manager_test.go
  - README.md
  - tools/local-sip-server/README.md
- Read Context:
  - docs/v3/designs/2026-04-06-v3-remove-local-sip-loopback-and-require-pbx-routing-for-outbound-calls.md
  - internal/engine/integration_test.go
- Checks:
  - go test ./internal/engine -run "TestResolveOutboundNumber|TestResolveTarget" -count=1
  - rg -n "loopback|PBX를 거치지 않고|helper extension" README.md tools/local-sip-server/README.md
  - manual: 두 SIP Instance가 같은 PBX를 보는 상태에서 local DN 발신이 PBX host URI로 나가는지 확인
- Parallel-safe: no

## Notes
- localhost 다중 diago 인스턴스 제약 때문에 2-party integration test skip 자체는 유지할 수 있다.
- 이번 slice에서는 loopback을 옵션화하지 않고 제거한다.
