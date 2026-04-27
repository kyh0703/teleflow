---
feature: start-node-pbx-required-fields
status: plan_ready
created_at: 2026-04-24T10:07:39+09:00
---

# Start Node PBX Required Fields

## Goal

Start 실행 시 `Required fields missing` toast가 부정확하게 뜨는 PBX 검증 경로를 확인하고, 실제로 실행 대상 Start가 유효한 경우에는 불필요하게 막지 않도록 수정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md`
  - `docs/v3/completed/scenario-register-requires-pbx-host.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/lib/validation.ts`의 `validatePbxRequirements`는 register-enabled Start와 PBX-routed outbound command를 PBX 필요 대상으로 본다.
  - PBX 검증은 `pbxHost`, selected `pbxInstanceId`/`serverId`, 또는 단일 configured PBX default를 effective PBX로 인정한다.
  - `frontend/src/features/scenario/builder/hooks/use-validation.ts`는 `required-field` 오류가 여러 개면 `N nodes have missing required fields. First: ...` toast를 만든다.
  - canvas run, scenario tree run, persist-before-run 경로가 모두 frontend validation/snapshot을 거쳐 backend `StartScenario`를 호출한다.
- Bug brief:
  - User reports that running from a StartNode shows `Required fields missing`.
  - Toast detail: `2 nodes have missing required fields. First: Start 1000 requires PBX settin...`
- Reproduction:
  - Open a flow with at least two Start nodes such as `1000` and another Start.
  - Start 실행을 시도한다.
  - The UI blocks execution with a required-field toast whose first error is `Start 1000 requires PBX setting`.
- Expected vs Actual:
  - Expected: Start execution should only be blocked when the relevant Start cannot resolve a PBX setting required by register or outbound routing, and the message should point to the actionable Start.
  - Actual: validation reports multiple missing required fields and the first message may be `Start 1000 requires PBX setting` even when the user is initiating execution from a Start node context.
- Suspected Cause:
  - The run path validates the whole flow before execution, so PBX-required Start nodes outside the intended run context can block the user.
  - Alternatively, the intended Start node has no effective PBX because multiple Settings PBX endpoints exist and no explicit PBX is selected.
  - Existing tests cover whole-scenario PBX validation but do not lock the user-reported Start execution context.
- Regression Risk:
  - Backend PBX routing requirement must remain intact.
  - Multiple PBX endpoints should still require explicit Start selection when a Start participates in execution.
  - Filtering validation too aggressively could allow invalid branches to reach backend execution.

## Plan Handoff
### Scope for Planning
- Identify the exact frontend run path that produces the user-reported toast.
- Add focused regression coverage for the Start execution/PBX-required validation behavior.
- If the bug is whole-flow validation leaking into a narrower Start execution context, scope PBX validation to the executable Start context without weakening normal full-scenario validation.
- If the bug is missing effective PBX on the intended Start, keep the validation but improve the path/copy/tests so the required selection is clear and no duplicate unrelated Start error is shown.
- Keep backend `PBXHost` requirements unchanged.

### Success Criteria
- Reproducing the reported Start execution case no longer shows an unrelated `2 nodes have missing required fields` toast.
- A Start node with an effective PBX can run without being blocked by unrelated Start nodes.
- A Start node that really needs PBX selection is still blocked with `Start <dn> requires PBX setting`.
- Existing validation and scenario run tests continue to pass.

### Non-Goals
- Do not relax backend register/outbound PBX requirements.
- Do not redesign Settings SIP/PBX data storage.
- Do not change engine graph `StartNodes` execution semantics unless the frontend payload contract cannot solve the bug.
- Do not introduce a new run mode beyond the user-reported Start execution behavior.

### Open Questions
- 없음. The reported toast and existing validation code are enough to produce a focused diagnosis and regression test.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/hooks/use-validation.test.ts src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/components/scenario-tree.test.tsx`
- `cd frontend && npm run build`
- manual: create two Start nodes, make only one executable/currently intended Start valid, run from the Start context, and confirm unrelated Start PBX errors do not block that run.
- manual: with multiple PBX settings and no PBX selected on the intended Start, confirm the UI still blocks with `Start <dn> requires PBX setting`.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/lib/validation.ts` and `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - run/persist caller tests around `frontend/src/features/scenario/builder/hooks/use-validation.ts`, `frontend/src/features/scenario/builder/components/canvas.tsx`, and `frontend/src/features/scenario/components/scenario-tree.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/hooks/use-validation.ts`
- Likely sequential dependencies:
  - Confirm run path and add regression test first, then change validation or caller scoping.
