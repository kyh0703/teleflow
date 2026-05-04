---
feature: browser-title-teleflow
status: plan_ready
created_at: 2026-05-04T10:38:47+09:00
---

# Browser Title TeleFlow

## Goal

Change the frontend browser document title from `sip flow editor` to `TeleFlow` for product-name consistency.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-22-v3-teleflow-window-title.md`
- Existing system facts:
  - Native Wails window title has a separate prior handoff: `teleflow-window-title`.
  - The Vite HTML shell still sets `<title>sip flow editor</title>`.
  - This feature is metadata/copy only and should not rename internal package, storage, schema, or runtime identifiers.
- User brief:
  - `P3 | 폴리시 | 브라우저 title이 sip flow editor | 제품명 일관성 낮음 | title을 TeleFlow로 변경`

## Plan Handoff
### Scope for Planning
- Update the browser HTML title in `frontend/index.html` to exactly `TeleFlow`.
- Verify the built/served HTML exposes the updated title.

### Success Criteria
- `frontend/index.html` contains `<title>TeleFlow</title>`.
- `npm --prefix frontend run build` succeeds.
- A dev server or built HTML smoke check confirms the title is no longer `sip flow editor`.

### Non-Goals
- Do not change Wails native window title in `main.go`.
- Do not rename Go module/import paths, local storage keys, route names, package names, or product docs.
- Do not change unrelated app copy or branding assets.

### Open Questions
- None.

### Suggested Validation
- `rg -n "<title>|sip flow editor|TeleFlow" frontend/index.html`
- `npm --prefix frontend run build`
- Optional smoke: run Vite and `curl` the served root HTML to confirm `<title>TeleFlow</title>`.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/index.html`
- Shared files to avoid touching in parallel:
  - `frontend/index.html`
- Likely sequential dependencies:
  - Update title before build/smoke validation.
