---
feature: release-readme-example-packaging
status: plan_ready
created_at: 2026-04-02T16:18:00+09:00
---

# Release README Example Packaging

## Goal

- 릴리즈 전에 외부 공개용 README와 example 자산을 정리하고, 로컬 SIP 서버 샘플 구성을 회사 고유 이름 없이 generic example 형태로 배포 가능하게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - root `README.md`는 현재 개발/빌드/로컬 SIP 서버 사용법을 설명하지만, 릴리즈용 example 자산 준비 절차와 symlink 기반 구성 가이드는 없다.
  - `tools/local-sip-server/`는 Docker Compose와 Asterisk 설정 파일(`asterisk/pjsip.conf`, `asterisk/extensions.conf`, `asterisk/rtp.conf`)을 직접 참조한다.
  - repo 검색 기준으로 `is_aa_master`는 현재 tracked source에서 직접 발견되지 않았다.
  - `sil` 문자열은 주로 `frontend/src/assets/fonts/OFL.txt` 라이선스 문구와 unrelated generated/dependency text에 존재해 변경 대상이 아니다.
- User brief:
  - 릴리즈 준비용으로 README 파일과 example을 추가하고 싶다.
  - 테스트 쪽의 `is_aa_master`와 `sil` 같은 회사 소스 이름은 지우고 비슷한 일반 이름으로 구성하고 싶다.
  - `README.md`에는 필요한 파일을 심볼릭 링크로 묶어서 빌드하라는 가이드를 넣고 싶다.

## Plan Handoff
### Scope for Planning
- 공개용 sample asset 후보인 `tools/local-sip-server` 설정을 example 파일 구조로 정리하고, compose/build가 example 파일을 symlink 또는 copy로 참조할 수 있게 만든다.
- root `README.md`에 릴리즈용 example 자산 준비 절차와 symlink 기반 빌드 가이드를 추가한다.
- 필요하면 `tools/local-sip-server/README.md`도 example 파일명과 generic 계정/route 이름 기준으로 함께 갱신한다.
- tracked source 안에서 발견되지 않은 `is_aa_master`는 무리하게 추측해 수정하지 않고, 실제 공개 대상 파일 범위 안에서 generic naming 정리만 수행한다.

### Success Criteria
- repo에 공개 가능한 example 자산이 추가되거나 정리되어, 실제 private-specific 파일 없이도 로컬 SIP 서버 구성 방법을 문서화할 수 있다.
- root `README.md`가 example 파일을 symlink로 묶는 절차와 빌드/실행 흐름을 설명한다.
- 로컬 SIP 서버 문서와 실제 파일명이 일치하고, generic naming으로 이해 가능하다.
- 관련 build/test 또는 설정 검증이 통과한다.

### Non-Goals
- SIP 엔진 동작 변경
- frontend/backend 제품 기능 변경
- 라이선스 파일의 `SIL Open Font License` 문구 수정

### Open Questions
- `is_aa_master`는 현재 tracked source에서 발견되지 않았으므로, 실제 private-specific 이름 제거 범위는 `tools/local-sip-server` example 자산 기준으로 해석한다.

### Suggested Validation
- `docker compose -f tools/local-sip-server/compose.yml config`
- `go test ./...`
- manual: README 절차대로 example 파일 symlink 구성 후 `docker compose -f tools/local-sip-server/compose.yml up -d --build`가 동작하는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `README.md`
  - `tools/local-sip-server/README.md`
  - `tools/local-sip-server/compose.yml`
  - `tools/local-sip-server/asterisk/*` 또는 대응 example 파일
- Shared files to avoid touching in parallel:
  - `README.md`
  - `tools/local-sip-server/compose.yml`
- Likely sequential dependencies:
  - example 파일명/참조 방식을 먼저 정한 뒤 README와 local-sip-server README를 맞춰야 한다.
