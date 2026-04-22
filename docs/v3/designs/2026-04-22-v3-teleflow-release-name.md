---
feature: teleflow-release-name
status: plan_ready
created_at: 2026-04-22T11:00:13+09:00
---

# TeleFlow Release Name

## Goal

Rename the Wails application and release output filename to `TeleFlow` so distribution artifacts and user-facing app naming are friendlier than `teleflow` or temporary filenames.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `wails.json`
- Existing system facts:
  - The project uses Wails v2.12.0.
  - `wails.json` currently controls the Wails app name, output filename, and frontend build commands.
  - The current output filename is a temporary-looking value.
- User brief:
  - Change the output filename and app naming to `TeleFlow`.
  - Push the completed change to `main`.

## Plan Handoff
### Scope for Planning
- Update Wails release metadata so generated app artifacts use `TeleFlow`.
- Check whether the app name is surfaced elsewhere in code, package metadata, or docs that should be kept consistent for release identity.
- Keep the change narrowly scoped to naming/release metadata.

### Success Criteria
- Wails build configuration uses `TeleFlow` as the app/release name.
- Release output filename no longer uses the temporary filename.
- Any directly coupled local metadata is updated only where needed for consistency.
- The change is committed and pushed to `main` without including unrelated existing worktree changes.

### Non-Goals
- Do not rename the Go module or repository path.
- Do not redesign UI branding beyond directly coupled app/release name metadata.
- Do not modify unrelated active feature plans or generated files.

### Open Questions
- None. Use `TeleFlow` as the product and artifact name.

### Suggested Validation
- Inspect Wails config and any package metadata references.
- Run the narrowest available build/config check if dependencies are already present; otherwise explain the skipped validation.
- Confirm `git diff` contains only the intended rename/output changes and this design/plan workflow artifact.

### Parallelization Hints
- Candidate write boundaries:
  - Wails app config and directly coupled metadata files.
  - Documentation handoff/plan files.
- Shared files to avoid touching in parallel:
  - `wails.json`
  - release/package metadata files if changed.
- Likely sequential dependencies:
  - Determine all release-name references before editing to avoid inconsistent artifact naming.
