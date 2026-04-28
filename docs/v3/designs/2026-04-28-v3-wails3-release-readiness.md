---
feature: wails3-release-readiness
status: plan_ready
created_at: 2026-04-28T17:59:08+09:00
---

# Wails3 Release Readiness

## Goal

Make the current Wails3 migration release-ready for local Linux dev/build/run by aligning Wails runtime versions, refreshing generated bindings, fixing the current sidebar test mismatch, and verifying the full build path.

## Context / Inputs
- Source docs:
  - `docs/v3/designs/2026-04-22-v3-wails-v3-manifest-updates.md`
  - `docs/v3/completed/wails-v3-manifest-updates.md`
- Existing system facts:
  - Go module and installed `wails3` CLI are on `v3.0.0-alpha.78`.
  - Frontend currently depends on `@wailsio/runtime` `^3.0.0-alpha.79`.
  - `frontend/src/layouts/app-sidebar.test.tsx` expects a light rail in light mode, while `AppSidebar` always applies the dark rail classes.
  - Current update support is manifest check/status only.
- User brief:
  - Implement the Wails3 release readiness plan using the add-feature workflow.

## Plan Handoff
### Scope for Planning
- Pin frontend Wails runtime to the same alpha version as the Go module and CLI.
- Regenerate Wails TypeScript bindings from the current Go services.
- Fix the sidebar light/dark class mismatch without changing navigation behavior.
- Verify Wails3 dev/build readiness with backend, frontend, and Wails build checks.

### Success Criteria
- `@wailsio/runtime`, Go Wails module, and installed Wails CLI target `v3.0.0-alpha.78`.
- Generated bindings are refreshed and not manually edited.
- The existing sidebar light/dark test passes.
- Go tests, frontend typecheck/tests, `wails3 doctor`, and `wails3 task build` pass.

### Non-Goals
- Implementing automatic update download/install.
- Changing update manifest schema or update service APIs.
- Building installer packages, signing, notarization, or cross-platform release packaging.
- Reworking unrelated active docs or existing dirty user changes.

### Open Questions
- None for this slice.

### Suggested Validation
- `wails3 doctor`
- `go test ./...`
- `cd frontend && npm exec tsc -- --noEmit`
- `cd frontend && npm exec vitest run`
- `wails3 task build`
- `wails3 task run` manual smoke if a desktop session is available.

### Parallelization Hints
- Candidate write boundaries:
  - Runtime dependency and lockfile: `frontend/package.json`, `frontend/package-lock.json`
  - Generated bindings: `frontend/bindings/**`
  - Sidebar visual contract: `frontend/src/layouts/app-sidebar.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/package-lock.json`
  - generated files under `frontend/bindings/**`
- Likely sequential dependencies:
  - Runtime pin before `npm install`.
  - Bindings regeneration before final frontend build verification.
