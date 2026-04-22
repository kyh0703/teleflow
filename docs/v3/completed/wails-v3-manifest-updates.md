# Wails V3 Manifest Updates

## Goal
- Wails v3로 앱 bootstrap과 bindings를 전환하고, manifest 기반 업데이트 확인 상태를 DB와 frontend에 연결해 사용자가 설정/푸터에서 현재 버전과 업데이트 가능 여부를 확인할 수 있게 한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-22-v3-wails-v3-manifest-updates.md`
- https://v3alpha.wails.io/migration/v2-to-v3/
- https://v3alpha.wails.io/guides/distribution/auto-updates/
- https://v3alpha.wails.io/quick-start/installation/

## Workspace
- Branch: feat/v3-wails-v3-manifest-updates
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Wails v2 app bootstrap/runtime 사용부를 Wails v3 service/window 구조로 전환하고 generated bindings 경로를 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `go.mod`
  - `go.sum`
  - `wails.json`
  - `main.go`
  - `app.go`
  - `internal/logbridge/logbridge.go`
  - `internal/engine/events.go`
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager.go`
  - `internal/binding/engine_binding.go`
  - `internal/binding/scenario_binding.go`
  - `internal/binding/media_binding.go`
  - generated Wails binding/runtime files under `frontend/wailsjs/**` or the Wails v3 replacement bindings directory
  - frontend import paths that consume generated bindings/runtime
- Read Context:
  - `docs/v3/designs/2026-04-22-v3-wails-v3-manifest-updates.md`
  - `docs/ARCHITECTURE.md`
  - Wails v3 migration docs
- Checks:
  - `go test ./internal/engine -count=1`
  - `go test ./internal/binding -count=1`
  - `npm --prefix frontend run build`
  - `wails3 generate bindings`
- Parallel-safe: no

### Task T2
- Goal: update manifest persistence와 backend update-check service를 추가해 현재 버전, manifest URL, 마지막 확인 결과, 수동 manifest 비교 API를 제공한다.
- Depends on:
  - T1
- Write Scope:
  - `app.go`
  - `main.go`
  - `internal/update/...`
  - `internal/binding/update_binding.go`
  - DB initialization path that creates update settings/check tables
  - `go.mod`
  - `go.sum`
- Read Context:
  - `internal/scenario/repository.go`
  - `internal/binding/*_binding.go`
  - Wails v3 auto-update manifest format docs
- Checks:
  - `go test ./internal/update -count=1`
  - `go test ./internal/scenario -count=1`
  - `go test ./... -count=1`
- Parallel-safe: no

### Task T3
- Goal: frontend 설정 또는 footer에서 manifest URL 저장/check 실행/status 확인을 제공하고 footer에 현재 앱 버전을 표시한다.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/features/settings/...`
  - `frontend/src/layouts/...`
  - `frontend/src/features/update/...`
  - `frontend/src/lib/i18n/...`
  - generated update binding consumer imports
  - relevant frontend tests
- Read Context:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/execution/store/execution-store.ts`
- Checks:
  - `npm --prefix frontend run build`
  - targeted Vitest tests for settings/footer update UI
- Parallel-safe: no

### Task T4
- Goal: integrated verification을 수행하고 Wails v3 production build 가능 여부와 남은 packaging/update-install non-goals를 명확히 남긴다.
- Depends on:
  - T3
- Write Scope:
  - `docs/v3/plans/wails-v3-manifest-updates.md`
- Read Context:
  - all changed files from T1-T3
- Checks:
  - `go test ./... -count=1`
  - `npm --prefix frontend run build`
  - `wails3 build`
  - manual: settings/footer에서 app version, manifest URL 저장, update check result 표시 확인
- Parallel-safe: no

## Notes
- Wails v3는 현재 alpha 계열 문서와 CLI를 사용하므로, migration 중 API 차이가 문서와 다르면 현재 installed CLI/API 기준으로 구현한다.
- 이 feature는 manifest 확인과 상태 저장까지만 닫는다. 업데이트 다운로드, 설치 적용, patch 생성, 배포 파이프라인은 후속 feature로 분리한다.
- 기본 manifest URL은 비워 두고, 사용자가 설정에서 저장한 URL을 우선 사용한다.
