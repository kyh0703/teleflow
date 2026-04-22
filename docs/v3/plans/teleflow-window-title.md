# TeleFlow Window Title

## Goal
- Wails 런타임 window title에 남아 있는 `teleflow` 표시를 `TeleFlow`로 수정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-22-v3-teleflow-window-title.md`
- `main.go`
- `wails.json`

## Workspace
- Branch: fix/v3-teleflow-window-title
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Wails runtime app title을 `TeleFlow`로 바꾸고 stale title reference를 검증한다.
- Depends on:
  - none
- Write Scope:
  - `main.go`
- Read Context:
  - `wails.json`
  - `docs/v3/designs/2026-04-22-v3-teleflow-window-title.md`
- Checks:
  - `rg -n "Title:\\s+\"teleflow\"|tmp\\.erS3l8e2Pm|name\": \"teleflow\"|TeleFlow" main.go wails.json README.md docs/ARCHITECTURE.md`
  - `go test ./... -count=1`
  - `npm --prefix frontend run build`
  - `wails build -dryrun`
- Parallel-safe: no

## Notes
- `teleflow` Go module/import paths, app config directory, and existing localStorage/persist keys are internal compatibility identifiers and are intentionally outside this bug fix.
