# Browser Title TeleFlow

## Goal
- Browser/Vite HTML shell title을 `TeleFlow`로 바꿔 제품명 일관성을 맞춘다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-04-v3-browser-title-teleflow.md
- frontend/index.html

## Workspace
- Branch: fix/v3-browser-title-teleflow
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: frontend HTML shell의 browser title을 `TeleFlow`로 변경하고 build/smoke 검증한다.
- Depends on:
  - none
- Write Scope:
  - frontend/index.html
- Read Context:
  - docs/v3/designs/2026-05-04-v3-browser-title-teleflow.md
  - docs/v3/designs/2026-04-22-v3-teleflow-window-title.md
- Checks:
  - `rg -n "<title>|sip flow editor|TeleFlow" frontend/index.html`
  - `npm --prefix frontend run build`
  - `npm --prefix frontend exec vitest run -- --root frontend`
  - manual: run Vite and confirm served root HTML contains `<title>TeleFlow</title>`
- Parallel-safe: no

## Notes
- Wails native window title, Go module/import paths, storage keys, schema identifiers, and broader product copy are intentionally outside this plan.

## Execution
- Status: draft PR opened.
- PR: https://github.com/kyh0703/teleflow/pull/150
- Commit: 7850b6f Set browser title to TeleFlow
- Files Changed:
  - frontend/index.html
- Verification:
  - `rg -n "<title>|sip flow editor|TeleFlow" frontend/index.html`
  - `npm --prefix frontend run build`
  - `npm --prefix frontend exec vitest run -- --root frontend`
  - Vite smoke confirmed served root HTML contains `<title>TeleFlow</title>`.
