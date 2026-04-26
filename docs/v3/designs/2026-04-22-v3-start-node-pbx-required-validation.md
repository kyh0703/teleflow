---
feature: start-node-pbx-required-validation
status: plan_ready
created_at: 2026-04-22T22:06:16+09:00
---

# Start Node PBX Required Validation

## Goal

Start node에 PBX 설정이 있는데도 실행 전 validation에서 `Start requires PBX setting`이 표시되는 회귀를 제거한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
  - `docs/v3/designs/2026-04-22-v3-scenario-register-requires-pbx-host.md`
- Existing system facts:
  - Start node는 persisted type `sipInstance`를 유지한다.
  - 실행 전 validation은 `frontend/src/features/scenario/builder/lib/validation.ts`의 `validatePbxRequirements`에서 PBX 필요 여부를 판단한다.
  - save/run snapshot은 `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`에서 Settings PBX를 `pbxHost`, `pbxPort`, `pbxTransport`로 반영한다.
  - 기존 v3 계약은 register/outbound 흐름이 PBX routing을 반드시 사용하도록 유지한다.
- Bug brief:
  - `2 nodes have missing required fields. First: Start requires PBX setting`
  - 사용자는 StartNode에 PBX setting을 했는데 위 validation toast가 표시된다고 보고했다.
- Reproduction:
  - Start node에 PBX setting을 선택하거나 저장된 PBX snapshot을 가진 scenario를 연다.
  - register-enabled Start 또는 outbound command가 있는 flow에서 run/validation을 실행한다.
  - validation이 실제 PBX 설정을 인정하지 못하면 `Start requires PBX setting`을 표시한다.
- Expected vs Actual:
  - Expected: Start node가 선택된 PBX setting 또는 저장된 PBX snapshot을 가지고 있으면 PBX required validation을 통과한다.
  - Actual: 일부 Start node data shape에서 PBX 설정이 있는데도 validation이 missing required field로 판단한다.
- Suspected Cause:
  - validation이 실행 snapshot과 동일한 effective PBX 판정 기준을 공유하지 못한다.
  - 저장된 scenario의 legacy/snapshot field 조합 또는 selected PBX id mismatch가 validation에서 false negative를 만든다.
- Regression Risk:
  - PBX requirement를 너무 느슨하게 만들면 register/outbound 실행이 backend에서 `register requires PBX host`로 실패할 수 있다.
  - multiple PBX settings에서는 explicit 선택 요구를 유지해야 한다.
  - Start node rename 이후에도 persisted `sipInstance` contract는 유지해야 한다.

## Plan Handoff
### Scope for Planning
- `validatePbxRequirements`가 Start node의 저장된 PBX snapshot과 Settings PBX 선택을 실행 snapshot과 같은 의미로 해석하도록 고친다.
- PBX selected id가 Settings에 없더라도 저장 payload에 `pbxHost` snapshot이 남아 있으면 유효한 PBX 설정으로 인정한다.
- stale selected id와 empty host는 계속 validation error로 남긴다.
- 관련 validation regression test를 먼저 추가한다.

### Success Criteria
- `pbxInstanceId`/`serverId`와 matching Settings PBX가 있으면 `Start requires PBX setting`이 표시되지 않는다.
- 저장된 `pbxHost` snapshot만 있는 Start node도 PBX required validation을 통과한다.
- matching Settings PBX가 없고 `pbxHost` snapshot도 없으면 기존처럼 `Start requires PBX setting`이 표시된다.
- multiple PBX settings에서 explicit selection 없는 Start node는 기존처럼 validation error를 유지한다.

### Non-Goals
- Backend PBX requirement를 완화하지 않는다.
- Settings SIP/PBX model을 재설계하지 않는다.
- Start node persisted type을 `sipInstance`에서 변경하지 않는다.
- validation toast grouping UX를 전면 변경하지 않는다.

### Open Questions
- 없음. 이번 수정은 frontend validation false negative에 한정한다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts`
- `cd frontend && npm exec vitest run src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx src/features/scenario/builder/lib/validation.test.ts`
- `cd frontend && npm run build`
- manual: Start node에 PBX setting을 선택한 register flow에서 run validation이 통과하는지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - validation test로 false negative를 고정한 뒤 implementation을 수정한다.
