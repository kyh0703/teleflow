---
feature: teleflow-window-title
status: plan_ready
created_at: 2026-04-22T13:25:33+09:00
---

# TeleFlow Window Title

## Goal

Ensure the running Wails app displays `TeleFlow` instead of stale `teleflow` runtime title text.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-22-v3-teleflow-release-name.md`
- Existing system facts:
  - `wails.json` already sets `name` and `outputfilename` to `TeleFlow`.
  - The Wails app runtime options in `main.go` still set `Title: "teleflow"`.
- Bug brief:
  - User still sees `teleflow` in the app after the TeleFlow rename.
- Reproduction:
  - Launch the Wails app and inspect the native app/window title.
- Expected vs Actual:
  - Expected: app/window title shows `TeleFlow`.
  - Actual: app/window title still shows `teleflow`.
- Suspected Cause:
  - `options.App.Title` in `main.go` was not updated during the initial rename.
- Regression Risk:
  - Low. This is a metadata/title-only change.

## Plan Handoff
### Scope for Planning
- Update the Wails runtime title from `teleflow` to `TeleFlow`.
- Confirm no other user-facing app-name metadata remains stale.

### Success Criteria
- `main.go` sets the Wails app title to `TeleFlow`.
- Search confirms no remaining stale `teleflow` user-facing app/window title reference.
- Existing internal module/import/storage identifiers remain unchanged.

### Non-Goals
- Do not rename Go module imports.
- Do not migrate config directories or local storage keys.
- Do not change product copy beyond stale app/window title metadata.

### Open Questions
- None.

### Suggested Validation
- `rg -n "Title:\\s+\"teleflow\"|tmp\\.erS3l8e2Pm|name\": \"teleflow\"|TeleFlow" main.go wails.json README.md docs/ARCHITECTURE.md`
- `go test ./... -count=1`
- `npm --prefix frontend run build`
- `wails build -dryrun`

### Parallelization Hints
- Candidate write boundaries:
  - `main.go`
  - bug handoff and plan docs
- Shared files to avoid touching in parallel:
  - `main.go`
- Likely sequential dependencies:
  - Update runtime title before validation.
