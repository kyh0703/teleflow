# Wails3 Release Readiness

## Workspace
- Branch: `feat/v3-wails3-release-readiness`
- Base: `main`
- Isolation: linked worktree at `.worktrees/feat-v3-wails3-release-readiness`

## Goal
Stabilize the current Wails3 migration for release readiness by aligning Wails runtime versions, refreshing generated bindings, fixing the current sidebar test mismatch, and verifying the Wails3 build path.

## Context
- Source design: `docs/v3/designs/2026-04-28-v3-wails3-release-readiness.md`
- Current Go module and local CLI use `github.com/wailsapp/wails/v3 v3.0.0-alpha.78`.
- Frontend currently uses `@wailsio/runtime` `^3.0.0-alpha.79`.
- Current failing frontend test expects light sidebar rail classes in light mode.
- Update installation is out of scope; existing manifest check behavior remains unchanged.

## Task Graph

### Task ID: T1-runtime-version-alignment
- Goal: Pin frontend Wails runtime to `3.0.0-alpha.78` and refresh the lockfile.
- Depends on: none
- Write Scope: `frontend/package.json`, `frontend/package-lock.json`
- Read Context: `go.mod`, installed `wails3 version`
- Checks: `cd frontend && npm ls @wailsio/runtime --depth=0`
- Parallel-safe: no

### Task ID: T2-generated-bindings
- Goal: Regenerate Wails TypeScript bindings against the current Go service surface.
- Depends on: T1-runtime-version-alignment
- Write Scope: `frontend/bindings/**`
- Read Context: `main.go`, `app.go`, `internal/binding/**`, `internal/update/**`
- Checks: `wails3 generate bindings -clean=true -ts ./...`, then inspect generated diff for unexpected API churn
- Parallel-safe: no

### Task ID: T3-sidebar-test-contract
- Goal: Fix the sidebar light/dark rail class mismatch while preserving existing behavior.
- Depends on: none
- Write Scope: `frontend/src/layouts/app-sidebar.tsx`
- Read Context: `frontend/src/layouts/app-sidebar.test.tsx`
- Checks: `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx`
- Parallel-safe: yes

### Task ID: T4-release-readiness-verification
- Goal: Run the full readiness checks and confirm the Wails3 build path.
- Depends on: T1-runtime-version-alignment, T2-generated-bindings, T3-sidebar-test-contract
- Write Scope: none
- Read Context: `Taskfile.yml`, `build/config.yml`, `frontend/vite.config.ts`
- Checks: `wails3 doctor`, `go test ./...`, `cd frontend && npm exec tsc -- --noEmit`, `cd frontend && npm exec vitest run`, `wails3 task build`
- Parallel-safe: no

## Notes
- Do not edit generated binding files manually.
- Do not modify unrelated dirty docs or existing node palette changes.
- Do not implement update download/install in this plan.
