# Notices Release Notes

## Goal
- `/flow` root에 공지사항/릴리즈노트 preview를 추가하고, 로컬 SQLite에 저장되는 마크다운 공지 관리 흐름을 구현한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-26-v3-notices-release-notes.md`
- `frontend/src/routes/flow.index.tsx`
- `internal/scenario/repository.go`
- `internal/binding/scenario_binding.go`

## Workspace
- Branch: feat/v3-notices-release-notes
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: SQLite notice data model, repository methods, and Go binding DTO/API를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `internal/scenario/model.go`
  - `internal/scenario/repository.go`
  - `internal/scenario/repository_test.go`
  - `internal/binding/notice_binding.go`
  - `internal/binding/notice_dto.go`
  - `internal/binding/notice_binding_test.go`
  - `app.go`
  - `main.go`
- Read Context:
  - `docs/v3/designs/2026-04-26-v3-notices-release-notes.md`
  - `internal/binding/scenario_binding.go`
  - `internal/binding/scenario_dto.go`
  - `internal/update/service.go`
- Checks:
  - `go test ./internal/scenario ./internal/binding`
  - `go test ./...`
- Parallel-safe: no

### Task T2
- Goal: frontend notice API hook, local markdown editor, notice list/preview components를 추가한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/notices/**`
  - `frontend/bindings/teleflow/internal/binding/noticebinding.ts`
  - `frontend/bindings/teleflow/internal/binding/models.ts`
  - `frontend/bindings/teleflow/internal/binding/index.ts`
- Read Context:
  - `frontend/src/features/scenario/hooks/use-scenario-api.ts`
  - `frontend/src/components/ui/button.tsx`
  - `frontend/src/components/ui/input.tsx`
  - `frontend/src/components/ui/textarea.tsx`
  - `frontend/src/components/ui/select.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/notices`
  - `cd frontend && npm run build`
- Parallel-safe: no

### Task T3
- Goal: `/flow` root workspace에 공지사항 preview와 전체 보기/관리 진입을 통합한다.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/-flow.index.test.tsx`
- Read Context:
  - `frontend/src/features/notices/**`
  - `docs/v3/designs/2026-04-26-v3-notices-release-notes.md`
- Checks:
  - `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/features/notices`
  - `cd frontend && npm run build`
  - `manual: /flow root에서 빈 상태, 최신 공지 강조, 전체 보기/관리 패널, 마크다운 preview를 확인한다.`
- Parallel-safe: no

## Notes
- 새 npm/go dependency 없이 textarea 기반 markdown editor와 simple preview로 구현한다.
- Wails binding generation이 자동화되어 있지 않으면 기존 `frontend/bindings` 패턴에 맞춰 생성 산출물을 수동 보강한다.
- `app.go`와 generated bindings는 shared file이므로 병렬 수정하지 않는다.
