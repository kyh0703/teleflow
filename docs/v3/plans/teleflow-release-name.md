# TeleFlow Release Name

## Goal
- Wails 배포 산출물과 사용자-facing 제품명을 `TeleFlow`로 정리해 임시 output filename과 `teleflow` 표시를 제거한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-22-v3-teleflow-release-name.md`
- `wails.json`
- `README.md`

## Workspace
- Branch: feat/v3-teleflow-release-name
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Wails app metadata와 직접 사용자-facing 문서명을 `TeleFlow`로 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `wails.json`
  - `README.md`
  - `docs/ARCHITECTURE.md`
- Read Context:
  - `docs/v3/designs/2026-04-22-v3-teleflow-release-name.md`
  - `frontend/src/features/settings/store/app-settings-store.ts`
  - `frontend/src/main.tsx`
  - `go.mod`
- Checks:
  - `rg -n "TeleFlow|TeleFlow|teleflow|tmp\\.erS3l8e2Pm|TeleFlow" wails.json README.md docs/ARCHITECTURE.md frontend/src go.mod`
  - `git diff -- wails.json README.md docs/ARCHITECTURE.md`
- Parallel-safe: no

### Task T2
- Goal: 변경 범위를 검증하고 unrelated dirty worktree 변경을 제외해 `main`에 반영 가능한 커밋을 만든다.
- Depends on:
  - T1
- Write Scope:
  - `docs/v3/plans/teleflow-release-name.md`
- Read Context:
  - changed files from T1
  - `git status --short --branch`
- Checks:
  - `go test ./... -count=1`
  - `npm --prefix frontend run build`
  - `git diff --stat`
- Parallel-safe: no

## Notes
- `go.mod` module name and existing `teleflow-*` localStorage/persist keys are compatibility/internal identifiers and should remain unchanged unless product-level migration is explicitly requested.
- Existing unrelated dirty changes in the primary workspace must not be included in this feature commit.
