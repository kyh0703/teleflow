---
feature: teleflow-internal-identifiers
status: plan_ready
created_at: 2026-04-22T13:34:22+09:00
---

# TeleFlow Internal Identifiers

## Goal

Rename remaining active project identifiers to `TeleFlow` / `teleflow` so current code, runtime storage names, local tooling, and active docs no longer use the legacy project name.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - Wails app name, output filename, and window title already use `TeleFlow`.
  - The Go module path, Go imports, app config directory, frontend persistence keys, local SIP server labels, and some active v3 docs still use the old identifier.
  - Historical v1/v2 archive docs include old repository paths, PR URLs, and execution logs.
- User brief:
  - Change `go.mod` and related identifiers to `teleflow`.
  - Remove the old project term from active code and current project-facing files.

## Plan Handoff
### Scope for Planning
- Rename the Go module path and all internal Go imports to `teleflow`.
- Rename runtime config and frontend persistence keys to `teleflow`.
- Rename local SIP server container/context/user-agent labels and current local server docs to `TeleFlow` / `teleflow`.
- Update current README and active v3 docs that describe current identifiers.
- Leave historical archive docs alone unless they are part of current active behavior.

### Success Criteria
- `go.mod` uses `module teleflow`.
- Current Go source imports compile against `teleflow/internal/...`.
- Runtime config directory uses `teleflow`.
- Frontend persisted storage keys use `teleflow-*`.
- Local SIP server naming uses `teleflow` / `TeleFlow`.
- `git grep -n -i` over active source/current docs, excluding historical v1/v2 archives, finds no legacy project term.

### Non-Goals
- Do not rename the git repository directory or GitHub remote URL.
- Do not rewrite historical v1/v2 archive records, PR URLs, old local paths, or old execution logs.
- Do not add automatic migration from the previous config/storage location in this slice.

### Open Questions
- None. Use `TeleFlow` for display text and `teleflow` for module, paths, storage keys, and machine identifiers.

### Suggested Validation
- `git grep -n -i "<legacy-project-name>" -- ':!docs/v1/**' ':!docs/v2/**' ':!node_modules/**' ':!.worktrees/**' ':!build/**'` returns no active-source/current-doc matches.
- `go test ./... -count=1`
- `npm --prefix frontend run build`
- `wails build -dryrun`

### Parallelization Hints
- Candidate write boundaries:
  - Go module/import/config files.
  - Frontend persistence key files.
  - Local SIP server tool files.
  - Current docs that describe current identifiers.
- Shared files to avoid touching in parallel:
  - `go.mod`
  - `app.go`
  - active v3 plan/design docs
- Likely sequential dependencies:
  - Go module path must be changed together with all internal imports before tests run.
