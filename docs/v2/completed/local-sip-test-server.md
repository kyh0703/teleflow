# Local SIP Test Server

## Goal
- repo 내부의 별도 디렉터리에서 올릴 수 있는 로컬 SIP 테스트 서버와 사용 절차를 추가해, SIPFLOW의 등록 및 기본 콜 플로우를 반복 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-01-v2-local-sip-test-server.md`
- `internal/engine/graph.go`
- `internal/engine/instance_manager.go`
- `README.md`

## Workspace
- Branch: feat/v2-local-sip-test-server
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: Docker 기반 로컬 SIP 테스트 서버 자산과 SIPFLOW 연동 문서를 추가해 개발자가 별도 디렉터리에서 서버를 띄우고 테스트 계정으로 앱을 검증할 수 있게 한다.
- Depends on:
  - none
- Write Scope:
  - `tools/local-sip-server/**`
  - `README.md`
  - `docs/v2/designs/2026-04-01-v2-local-sip-test-server.md`
- Read Context:
  - `internal/engine/graph.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/integration_test.go`
- Checks:
  - `docker compose -f tools/local-sip-server/compose.yml config`
  - `docker compose -f tools/local-sip-server/compose.yml up -d`
  - `docker compose -f tools/local-sip-server/compose.yml ps`
  - `docker compose -f tools/local-sip-server/compose.yml down -v`
  - `manual: SIPFLOW에서 테스트용 SIP Instance 2개를 로컬 서버로 등록하고 발신/수신 기본 시나리오를 확인`
- Parallel-safe: no

## Notes
- 앱 런타임 코드를 건드리지 않고 opt-in 로컬 인프라 자산과 운영 문서만으로 먼저 테스트 병목을 푸는 방향을 우선 적용한다.
