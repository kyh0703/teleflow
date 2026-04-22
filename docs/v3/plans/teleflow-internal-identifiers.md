# TeleFlow Internal Identifiers

## Goal
- active code, runtime persistence, local tooling, and current docs에서 legacy project identifier를 `TeleFlow` / `teleflow`로 바꾼다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-22-v3-teleflow-internal-identifiers.md`
- `go.mod`
- `app.go`
- `frontend/src/main.tsx`
- `frontend/src/features/settings/store/app-settings-store.ts`
- `tools/local-sip-server/`

## Workspace
- Branch: feat/v3-teleflow-internal-identifiers
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Go module path, internal imports, runtime config directory, frontend persistence keys, local SIP server identifiers, and current docs를 `TeleFlow` / `teleflow`로 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `go.mod`
  - Go files under `app.go`, `internal/`
  - `frontend/src/main.tsx`
  - `frontend/src/features/settings/store/app-settings-store.ts`
  - `tools/local-sip-server/**`
  - `README.md`
  - `docs/v3/designs/2026-04-14-v3-sqlite-wal-mode.md`
  - `docs/v3/designs/2026-04-22-v3-teleflow-release-name.md`
  - `docs/v3/designs/2026-04-22-v3-teleflow-window-title.md`
  - `docs/v3/plans/teleflow-release-name.md`
  - `docs/v3/plans/teleflow-window-title.md`
- Read Context:
  - `docs/v3/designs/2026-04-22-v3-teleflow-internal-identifiers.md`
  - `docs/ARCHITECTURE.md`
- Checks:
  - `git grep -n -i "<legacy-project-name>" -- ':!docs/v1/**' ':!docs/v2/**' ':!node_modules/**' ':!.worktrees/**' ':!build/**'`
  - `go test ./... -count=1`
  - `npm --prefix frontend run build`
  - `wails build -dryrun`
- Parallel-safe: no

## Notes
- Historical `docs/v1/**` and `docs/v2/**` archive records are excluded because they include old PR URLs, paths, and execution logs.
- Repository directory and remote URL renaming are outside this code change.
