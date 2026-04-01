---
feature: local-sip-test-server
status: plan_ready
created_at: 2026-04-01T12:00:00+09:00
---

# Local SIP Test Server

## Goal

- repo 안의 별도 디렉터리에서 로컬 SIP 서버를 독립 실행할 수 있게 해, SIPFLOW를 외부 PBX 없이 반복적으로 수동 검증할 수 있는 테스트 환경을 제공한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 저장소에는 Docker 기반 SIP 서버나 로컬 PBX fixture가 없어 실제 등록/호 연결 테스트를 반복하기 어렵다.
  - SIPFLOW의 SIP Instance는 이미 `register`, `registerAuth`, `pbxHost`, `pbxPort`, `pbxTransport` 같은 PBX 연결 필드를 지원한다.
  - integration test fixture는 기본적으로 non-PBX 시나리오에 맞춰져 있고, 수동 검증용 로컬 SIP 서버는 별도 runtime asset으로 추가하는 편이 현재 코드 경계와 맞다.
  - 사용자는 서버를 제품 코드와 분리된 디렉터리에서 함께 띄울 수 있길 원한다.
- User brief:
  - 지금 우리 디렉토리안에 로컬 SIP서버가 하나 필요해 디렉토리 다르게해서 서버도 같이 뛰울수있게 할수있어? 우리 제품을 테스트할 SIP로컬서버가 없으니 테스트가 힘들어

## Plan Handoff
### Scope for Planning
- `tools/` 또는 동등한 별도 디렉터리 아래에 로컬 SIP 서버 runtime asset을 추가한다.
- 개발자가 한 명령으로 SIP 테스트 서버를 올리고 내릴 수 있게 compose/runtime entrypoint를 제공한다.
- 최소 2개 이상의 테스트용 SIP 계정과 서버 접속 정보, SIPFLOW에서 어떻게 붙여서 검증하는지 문서화한다.
- 앱 코드 변경은 필요한 최소 범위로 제한하고, 우선은 로컬 테스트 인프라와 사용 절차를 닫는 single feature로 마무리한다.

### Success Criteria
- 저장소 안의 별도 디렉터리에서 로컬 SIP 서버를 독립적으로 실행/중지할 수 있다.
- SIPFLOW의 SIP Instance 설정에 바로 입력 가능한 host/port/transport/test credential 정보가 제공된다.
- 팀원이 README 또는 전용 문서만 보고 로컬 서버를 띄우고 SIPFLOW 수동 테스트를 재현할 수 있다.
- 서버 자산은 기존 앱 실행 흐름을 깨지 않고 opt-in 개발 도구로 동작한다.

### Non-Goals
- SIP 엔진 자체를 mock 서버로 대체하는 대규모 아키텍처 변경
- 자동화된 end-to-end 콜 시뮬레이터 전체 구축
- 프로덕션용 PBX 배포/운영 구성

### Open Questions
- 없음. 우선은 Docker 기반 로컬 SIP 테스트 서버와 문서화된 수동 검증 경로를 단일 feature로 닫는다.

### Suggested Validation
- `docker compose -f tools/local-sip-server/compose.yml config`
- `docker compose -f tools/local-sip-server/compose.yml up -d`
- `docker compose -f tools/local-sip-server/compose.yml ps`
- manual: SIPFLOW에서 테스트용 SIP Instance 2개를 로컬 서버로 등록하고 기본 발신/수신 시나리오를 실행해 본다.

### Parallelization Hints
- Candidate write boundaries:
  - local SIP server runtime assets: `tools/local-sip-server/**`
  - usage docs: `README.md`, `docs/`
- Shared files to avoid touching in parallel:
  - `README.md`
  - top-level compose/bootstrap docs if introduced
- Likely sequential dependencies:
  - 서버 runtime shape와 포트/계정 계약을 먼저 확정한 뒤 README와 테스트 절차를 맞춘다.
