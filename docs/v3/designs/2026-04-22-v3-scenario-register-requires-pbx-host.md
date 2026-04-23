---
feature: scenario-register-requires-pbx-host
status: plan_ready
created_at: 2026-04-22T17:28:59+09:00
---

# Scenario Register Requires PBX Host

## Goal

Settings에 PBX endpoint가 설정되어 있는데도 scenario start 시 `register requires PBX host`로 실패하는 경로를 제거하거나, 실행 전에 사용자가 고칠 수 있는 명확한 validation으로 바꾼다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-remove-local-sip-loopback-and-require-pbx-routing-for-outbound-calls.md`
  - `docs/v3/designs/2026-04-17-v3-start-sip-panel-dn-pbx-copy-cleanup.md`
- Existing system facts:
  - Backend register setup fails with `register requires PBX host` only when `SipInstanceConfig.PBXHost` is blank.
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts` snapshots selected Settings PBX into SIP Instance node fields before saving/running.
  - Settings PBX entries live in `frontend/src/features/settings/store/app-settings-store.ts`, while each Start/SIP Instance node stores a selected `pbxInstanceId`/`serverId`.
  - `remove-local-sip-loopback-and-require-pbx-routing-for-outbound-calls` intentionally requires PBX routing for register/outbound flows.
- Bug brief:
  - `Failed to start scenario: Error: {"message":"instance a87587d2-150a-453d-85ab-b74267ce7c92 register failed: register requires PBX host","cause":{},"kind":"RuntimeError"}`
  - User reports `127.0.0.1:5060 UDP` is open and configured, but scenario start still fails.
- Reproduction:
  - Configure a Settings SIP/PBX endpoint such as `127.0.0.1:5060` with UDP.
  - Run a scenario with a register-enabled Start/SIP Instance whose execution payload does not contain `pbxHost`.
  - Backend rejects register startup with `register requires PBX host`.
- Expected vs Actual:
  - Expected: a configured PBX endpoint is applied to the Start/SIP Instance run, or the UI blocks start/save with a clear "select PBX setting" style error.
  - Actual: backend receives blank `PBXHost` and surfaces a low-level runtime error.
- Suspected Cause:
  - The user configured a global Settings PBX endpoint but the Start/SIP Instance node did not carry a selected `pbxInstanceId`, or the selected id no longer matched the current settings entry.
  - The current runtime snapshot path deletes PBX fields when no matching PBX setting is found, so backend cannot distinguish missing node selection from a real register transport failure.
- Regression Risk:
  - Auto-applying a PBX setting could surprise multi-PBX scenarios if more than one endpoint exists.
  - Validation copy must not reintroduce local P2P/loopback expectations that v3 removed.
  - Existing saved scenarios with explicit `pbxHost` snapshots should continue to run.

## Plan Handoff
### Scope for Planning
- Diagnose the exact frontend/backend payload path that leaves `PBXHost` blank despite configured Settings.
- Add a focused regression test for register-enabled Start/SIP Instance nodes with missing or stale PBX selection.
- Fix the behavior with the smallest consistent contract:
  - if one Settings PBX exists, treat it as the effective default for a Start/SIP Instance without an explicit selected id; and/or
  - block start/save validation before backend execution when no effective PBX can be resolved.
- Keep backend PBX routing requirement intact.

### Success Criteria
- A register-enabled Start/SIP Instance with exactly one configured Settings PBX gets `pbxHost`, `pbxPort`, `pbxTransport`, and `registerIntervalSeconds` in the execution snapshot even if the node has no explicit PBX id.
- If no effective PBX setting exists, the UI validation explains that the Start/SIP Instance needs a PBX setting instead of allowing backend `register requires PBX host` to be the first user-facing failure.
- Multiple PBX settings still require an explicit node selection.
- Existing tests around PBX selection, dirty save, and scenario execution continue to pass.

### Non-Goals
- Do not relax backend register requirement for PBX host.
- Do not restore local SIP instance P2P loopback routing.
- Do not redesign the Settings SIP/PBX data model.
- Do not change SIP register/auth transaction semantics.

### Open Questions
- 없음. The bug is narrow enough to implement as a frontend snapshot/validation fix while preserving backend contracts.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx src/features/scenario/builder/lib/validation.test.ts`
- `cd frontend && npm run build`
- `go test ./internal/engine -run "TestParseScenario|TestBuildRegister|TestResolveOutboundNumber" -count=1`
- manual: with a single Settings SIP/PBX endpoint `127.0.0.1:5060 UDP`, run a register-enabled scenario whose Start node has no explicit PBX selection and confirm register attempts target the configured PBX.
- manual: with multiple Settings SIP/PBX endpoints and no Start node selection, confirm the UI blocks run with a clear PBX selection error.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts` and hook tests
  - `frontend/src/features/scenario/builder/lib/validation.ts` and validation tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - Resolve effective PBX snapshot behavior first, then align validation behavior and tests.
