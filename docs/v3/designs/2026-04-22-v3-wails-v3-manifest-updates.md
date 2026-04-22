---
feature: wails-v3-manifest-updates
status: plan_ready
created_at: 2026-04-22T10:52:26+09:00
---

# Wails V3 Manifest Updates

## Goal

- Wails 기반 앱을 v3로 전환하고, backend에서 원격 update manifest와 현재 앱 버전을 비교할 수 있게 한다.
- update manifest/check state를 SQLite DB에 저장하고, frontend 설정 또는 footer에서 manifest 확인과 앱 버전 확인이 가능하게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - Wails v3 auto-update docs: `https://v3alpha.wails.io/guides/distribution/auto-updates/`
  - Wails v3 migration docs: `https://v3alpha.wails.io/migration/from-v2-to-v3/`
- Existing system facts:
  - 현재 앱은 `go.mod`에서 `github.com/wailsapp/wails/v2 v2.12.0`을 사용한다.
  - 현재 `wails.json`은 `https://wails.io/schemas/config.v2.json` schema를 사용한다.
  - 앱 DB는 SQLite 파일 기반으로 운영되며, scenario repository가 현재 persistence 경계를 담당한다.
  - frontend는 Wails generated runtime/bindings를 통해 Go backend API를 호출한다.
- User brief:
  - Wails v3로 올려야 공식 updater 기반 접근이 가능하므로, backend에서 manifest를 비교하는 방식으로 업데이트 확인을 구현한다.
  - 그 내용을 DB에 반영하고, frontend 설정이나 footer에서 manifest를 확인할 수 있게 한다.
  - footer에 앱 버전을 표시한다.

## Plan Handoff
### Scope for Planning
- Wails v2에서 v3로 전환하기 위해 필요한 Go module, Wails config, app bootstrap, generated binding/runtime 변경 범위를 확인한다.
- 앱 버전을 build-time value 또는 config value로 backend에 주입하고 frontend에서 읽을 수 있게 한다.
- update manifest URL과 마지막 check result를 SQLite에 저장하는 persistence model을 설계한다.
- backend API를 추가해 현재 버전, manifest URL, 마지막 확인 결과, 수동 manifest check를 제공한다.
- 원격 manifest를 가져와 현재 앱 버전과 비교하고 checksum/url/release notes/platform key 같은 표시 가능한 정보를 정규화한다.
- frontend 설정 또는 footer에 update check control/status를 추가하고, footer에는 현재 앱 버전을 항상 표시한다.

### Success Criteria
- 앱이 Wails v3 기반으로 빌드 가능한 구조로 전환된다.
- backend가 현재 앱 버전과 원격 manifest version을 비교해 update available 상태를 반환한다.
- manifest URL과 마지막 확인 결과가 SQLite DB에 저장되고 앱 재시작 후에도 조회된다.
- frontend에서 manifest check를 수동 실행할 수 있고, 성공/실패/최신/업데이트 가능 상태를 확인할 수 있다.
- footer에 현재 앱 버전이 표시된다.
- 기존 scenario 저장/실행 기능이 regression 없이 유지된다.

### Non-Goals
- 업데이트 다운로드와 설치 자동 적용까지 구현하지 않는다.
- delta patch 생성 또는 배포 파이프라인 자동화는 포함하지 않는다.
- 앱스토어/MSIX/DMG/NSIS packaging 전체 개편은 포함하지 않는다.
- private update server 인증 설계는 포함하지 않는다.

### Open Questions
- Wails v3 migration에서 발생하는 API 차이가 크면, 먼저 buildable migration slice와 manifest feature slice로 분리해야 할 수 있다.
- 원격 manifest 기본 URL은 아직 확정되지 않았으므로, 비어 있는 설정값과 사용자 입력 가능한 설정을 기본으로 계획한다.

### Suggested Validation
- `go test ./... -count=1`
- `npm --prefix frontend run build`
- Wails v3 build command로 production build 검증
- frontend에서 manifest URL 저장, check 실행, footer app version 표시를 수동 검증

### Parallelization Hints
- Candidate write boundaries:
  - Wails migration/build slice: `go.mod`, `go.sum`, `wails.json`, `main.go`, generated `frontend/wailsjs/**`
  - update backend slice: new update package/repository/service files, DB schema initialization path
  - frontend surface slice: footer/settings components and generated bindings consumers
- Shared files to avoid touching in parallel:
  - `go.mod`
  - `go.sum`
  - `wails.json`
  - Wails generated binding/runtime files
  - DB initialization entry point
- Likely sequential dependencies:
  - Wails v3 migration must compile before generated bindings and frontend integration can be finalized.
  - Backend update API and generated bindings should land before frontend controls are wired.
