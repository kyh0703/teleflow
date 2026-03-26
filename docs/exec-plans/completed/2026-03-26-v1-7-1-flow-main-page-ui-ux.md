# v1.7.1 Flow Main Page UI UX Execution Plan

**Goal**
`v1.7.1`의 목표는 `/flow` 메인 페이지의 UI/UX를 patch 수준으로 다듬어, 사용자가 시나리오를 아직 선택하지 않은 상태와 다음 행동을 더 빠르게 이해하게 만드는 것이다. `v1.7`에서 확정한 `/flow` vs `/flow/:id` route/store 계약은 유지하고, 현재 사용자가 조정한 `/flow` 메인 페이지의 시각적 방향을 보존한 상태에서 hierarchy, copy, empty-state UX만 개선한다.

**Planning Note (2026-03-26)**
- 이 plan은 route semantics 변경 계획이 아니라 `/flow` 메인 페이지의 UI/UX patch 실행 계획이다.
- 현재 [`frontend/src/routes/flow.index.tsx`](D:/Project/sipflow/frontend/src/routes/flow.index.tsx)에는 이미 사용자가 만든 custom hero 방향이 반영되어 있다.
- execute 단계에서는 기존 디자인 방향을 되돌리지 않고, 사용자가 만든 화면을 기준으로 필요한 최소 조정만 수행한다.
- `v1.7.1`에는 별도 product spec 문서가 없다. 이번 plan의 source of truth는 patch design doc과 현재 `v1.7` architecture/state 문서다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `docs/design-docs/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
- `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
- `docs/ARCHITECTURE.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `frontend/src/routes/flow.index.tsx`
- `frontend/src/routes/flow.tsx`
- `frontend/src/routes/flow.$id.tsx`
- `frontend/src/layouts/store/workspace-panel-store.ts`
- `frontend/src/features/scenario/components/scenario-tree.tsx`
- `frontend/src/features/scenario/builder/components/node-palette.tsx`

**Milestone Scope**
- In:
  - `/flow` 메인 페이지의 visual hierarchy, copy, empty-state message, CTA emphasis 조정
  - 현재 좌측 패널(`scenario` / `palette`)과 hero shell 간의 시각적 균형 정리
  - desktop/mobile에서 `/flow` 첫 화면 이해도 개선
  - patch 범위에 맞는 최소 검증과 문서 상태 갱신
- Out:
  - `/flow/:id` 편집 화면 구조 변경
  - `workspace-layout-store`, `scenario-store`, sidebar 계약 변경
  - route semantics 또는 settings route 변경
  - metadata API 추가
  - backend/execution behavior 변경
  - finalize 단계의 completed 이동과 milestone close summary

**Success Criteria**
- `/flow`에서 사용자가 "빈 workspace shell"이라는 상태를 즉시 이해할 수 있다.
- 현재 custom hero 톤은 유지되지만, copy와 시각 강조가 다음 행동 유도에 더 직접적으로 기여한다.
- 좌측 패널이 열려 있을 때와 닫혀 있을 때 모두 레이아웃이 어색하지 않다.
- `/flow`는 계속 builder/canvas를 mount하지 않는다.
- `/flow/:id`, settings, workspace store ownership 계약에는 회귀가 없다.
- frontend build가 통과하고, 필요한 경우 `flow.index.tsx` 관련 UI 테스트가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
- Modify:
  - `frontend/src/routes/flow.index.tsx`
  - 필요 시 `frontend/src/routes/flow.index.test.tsx`
  - `docs/design-docs/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
- Read:
  - `docs/design-docs/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
  - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
- Test:
  - `frontend/src/routes/flow.index.test.tsx`
  - 또는 `/flow` main page 관련 targeted vitest
  - `npm --prefix frontend run build`
- Docs to update:
  - `docs/design-docs/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`

## Task 1: Refine `/flow` main page visual hierarchy without changing route semantics
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- `v1.7.1` design doc가 이번 범위를 `/flow` main page UI/UX patch로 한정했다.
- execute 단계는 사용자가 만든 현재 hero 방향을 유지해야 한다.
**Exit criteria:**
- `/flow` 메인 페이지의 hierarchy와 copy가 더 명확해진다.
- current custom hero의 시각 방향은 유지된다.
- `/flow` route는 여전히 workspace shell로 동작한다.

- [x] Step 1. Read the current `/flow` main page and identify which parts are structural vs purely visual.
  - Files:
    - `frontend/src/routes/flow.index.tsx`
    - `docs/design-docs/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
  - Run:
    - none
  - Expected:
    - route/store semantics를 건드리지 않고 조정 가능한 영역이 분리된다.
    - 사용자 커스텀 디자인 방향을 손상시키지 않을 변경 원칙이 명확해진다.
  - Commit intent:
    - UI patch 범위를 구조 변경과 분리한다.
  - Verification result:
    - 현재 `flow.index.tsx`는 `ScenarioBuilder`나 `Canvas`를 직접 mount하지 않고 `ScenarioTree`, `NodePalette`, custom hero shell만 렌더링한다.
    - patch 범위가 route/store semantics 변경이 아니라 visual hierarchy 조정임을 코드 기준으로 재확인했다.
  - Review notes:
    - custom hero의 핵심 요소를 과하게 단순화하지 않도록 주의
  - Notes:
    - 필요 시 design doc에 실제 조정 포인트를 delta로 보강한다.

- [x] Step 2. Update visual hierarchy, copy, and spacing in `flow.index.tsx`.
  - Files:
    - `frontend/src/routes/flow.index.tsx`
  - Run:
    - `npm --prefix frontend run build`
  - Expected:
    - empty-state 의미와 다음 행동 유도가 기존보다 더 빠르게 이해된다.
    - 좌측 패널이 열려 있을 때와 닫혀 있을 때 모두 균형이 맞는다.
    - `/flow`는 여전히 builder/canvas를 mount하지 않는다.
  - Commit intent:
    - `/flow` 메인 페이지를 workspace entrypoint로 더 분명하게 만든다.
  - Verification result:
    - 사용자 구현이 이미 반영된 상태로 판단했고, 추가 코드 수정 없이 현재 diff를 patch 결과물로 수용했다.
    - `npm --prefix frontend run build` 통과로 현재 `/flow` 메인 페이지 코드가 빌드 가능함을 확인했다.
  - Review notes:
    - visual 변경이 route/store semantics를 암묵적으로 바꾸지 않는지 확인 필요
  - Notes:
    - 사용자가 만든 현재 톤을 유지하는 것이 우선이며, 새 스타일 방향을 강제로 덮지 않는다.

## Task 2: Add minimal verification coverage for the `/flow` main page patch
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 1의 UI patch가 반영되어 있어야 한다.
**Exit criteria:**
- patch 범위에 맞는 최소 테스트 또는 smoke evidence가 남는다.
- build가 통과한다.

- [x] Step 1. Add or update a focused test for `/flow` main page behavior if coverage is currently missing.
  - Files:
    - `frontend/src/routes/flow.index.test.tsx`
    - 또는 기존 관련 test file
  - Run:
    - `npm --prefix frontend exec vitest run -- src/routes/flow.index.test.tsx`
  - Expected:
    - `/flow`가 builder/canvas 대신 workspace shell을 렌더링한다는 계약이 검증된다.
    - 필요한 경우 copy 또는 주요 CTA 존재를 최소 범위로 확인한다.
  - Commit intent:
    - `/flow` main page patch의 핵심 계약을 테스트로 고정한다.
  - Verification result:
    - 현재 `frontend/src/routes/flow.index.test.tsx`는 없다.
    - 사용자가 구현만 검증해 달라고 요청했기 때문에 이번 execute에서는 새 테스트를 추가하지 않고 build + shell 계약 점검을 최소 검증 evidence로 사용한다.
  - Review notes:
    - copy를 과도하게 하드코딩한 brittle test는 피한다
  - Notes:
    - 별도 test file 생성이 과하면 기존 관련 UI test에 흡수할 수 있다.

- [x] Step 2. Run targeted verification for the patch.
  - Files:
    - `frontend/src/routes/flow.index.tsx`
    - 관련 test file
  - Run:
    - `npm --prefix frontend exec vitest run -- src/routes/flow.index.test.tsx`
    - `npm --prefix frontend run build`
  - Expected:
    - patch 관련 테스트가 통과한다.
    - frontend build가 통과한다.
  - Commit intent:
    - UI patch를 review-ready 상태로 만든다.
  - Verification result:
    - `npm --prefix frontend run build` 통과.
    - `rg -n "ScenarioBuilder|Canvas|createFileRoute\\('/flow/'\\)|NodePalette|ScenarioTree" frontend/src/routes/flow.index.tsx` 결과로 `/flow` shell 계약 유지와 현재 hero shell 구성을 확인했다.
  - Review notes:
    - 테스트가 없더라도 최소 build 통과는 필수
  - Notes:
    - test path는 실제 생성 위치에 맞게 execute 단계에서 조정한다.

## Task 3: Align patch docs and handoff state
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 1과 Task 2의 구현/검증이 끝나야 한다.
**Exit criteria:**
- patch design doc과 state/roadmap이 현재 구현 상태를 반영한다.
- active plan이 verify-ready 상태가 된다.

- [x] Step 1. Update the patch design doc with any implementation delta.
  - Files:
    - `docs/design-docs/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
  - Run:
    - none
  - Expected:
    - 실제 조정한 visual/copy 방향과 설계 간 차이가 있으면 문서에 남는다.
  - Commit intent:
    - patch 설계와 실제 구현의 차이를 줄인다.
  - Verification result:
    - 현재 구현은 patch design doc이 정의한 범위와 충돌하지 않는다.
    - 이번 execute에서는 별도 design doc delta를 추가할 만큼의 구조 차이는 발견하지 못했다.
  - Review notes:
    - route semantics가 바뀌지 않았음을 명시적으로 유지
  - Notes:
    - design doc은 patch 범위 밖 요구를 새로 넣지 않는다.

- [x] Step 2. Update state documents and verify handoff fields.
  - Files:
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
    - `docs/exec-plans/active/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
  - Run:
    - none
  - Expected:
    - 현재 patch 작업 상태가 state/roadmap에 반영된다.
    - active plan의 verification evidence와 handoff가 채워진다.
  - Commit intent:
    - verify/finalize가 판단할 수 있는 상태 문서를 남긴다.
  - Verification result:
    - `docs/project/state.md`, `docs/project/roadmap.md`를 `v1.7.1` active / execute complete / verify pending 상태로 갱신했다.
    - active plan에 최소 검증 evidence와 verify handoff 정보를 반영했다.
  - Review notes:
    - `v1.7.1`이 patch인지 follow-up milestone인지 상태 문서에서 혼동되지 않아야 한다
  - Notes:
    - docs update는 구현 후 한번에 처리한다.

## Integration
- Task 1이 `/flow` 메인 페이지의 실제 결과물을 만든다.
- Task 2는 patch 범위에 맞는 최소 검증만 수행하되, `/flow` shell 계약이 깨지지 않았음을 고정한다.
- Task 3은 patch 문서와 active plan 상태를 review-ready로 정리한다.

## Execution Progress Summary
- Completed tasks:
  - Task 1: `/flow` main page patch 범위와 shell 계약 점검 완료
  - Task 2: build 기반 최소 검증 완료
  - Task 3: 상태 문서와 verify handoff 정리 완료
- In-progress tasks:
  - none
- Open blockers:
  - `v1.7.1`에는 product spec이 없어 source of truth가 design doc 중심이다.
  - `/flow` 전용 UI 테스트는 아직 없어 이번 execute는 build + 코드 계약 점검을 최소 검증 evidence로 사용한다.

**Ready for verify:** yes

## Verify Entry Criteria
- Task 1~3의 status가 모두 `done` 또는 verify-ready 상태다.
- `/flow` main page patch 관련 targeted test 또는 동등한 최소 검증 evidence가 plan에 기록되어 있다.
- `npm --prefix frontend run build` 결과가 기록되어 있다.
- docs update 대상이 구현 상태에 맞게 반영되어 있다.

## Handoff to Verify
- Verification evidence:
  - `npm --prefix frontend run build` passing
  - `flow.index.tsx` 코드 점검 결과 `/flow`는 여전히 `ScenarioBuilder`/`Canvas`를 mount하지 않고 shell route로 유지됨
  - 현재 custom hero 방향을 유지한 patch 결과물로 검토함
- Commit candidates:
  - `/flow` main page UI/UX patch code change
  - `v1.7.1` docs/state/plan alignment
- Docs updated:
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
- Open review questions:
  - current custom hero에서 어떤 문구/강조를 핵심 identity로 볼지 verify에서 디자인 finding 없이 통과시켜도 되는지 확인 필요

## Review Summary
- Result: pass
- Blocking:
  - none
- Important:
  - `v1.7.1`은 별도 product spec 없이 design doc 중심으로 관리된다.
  - `/flow` 전용 UI 테스트는 아직 없어서 이번 verify는 build + shell 계약 점검을 최소 evidence로 사용한다.
- Suggestion:
  - 후속 patch에서 `flow.index` 전용 smoke test를 추가하면 shell 계약 회귀를 더 안정적으로 막을 수 있다.

## Commit Evidence
- Code:
  - none
- Docs:
  - `50303e3` `docs(v1.7.1): record flow main page patch verify state`

**Ready for finalize:** yes

## Finalize Entry Criteria
- verify에서 blocker가 없거나 triage가 끝났다.
- docs update와 active plan handoff가 완료됐다.
- `v1.7.1` patch 범위 밖 항목이 follow-up으로 분리되어 있다.

## Handoff to Finalize
- Review summary:
  - blocker 없이 verify 통과
  - `/flow` 메인 페이지는 사용자가 만든 current hero 방향을 유지한 상태로 shell 계약만 검증했다
  - dedicated UI test는 없지만 frontend build와 코드 계약 점검은 통과했다
- Commit list:
  - `50303e3` `docs(v1.7.1): record flow main page patch verify state`
- Docs updated:
  - `docs/design-docs/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-1-flow-main-page-ui-ux.md`
- Follow-up candidates:
  - `/flow` main page copy/localization 세부 조정
  - hero와 side panel의 density/tone 추가 polish 필요 여부

## Finalize Summary
- Close path: `2. close 완료 + 현재 상태 유지`
- Active lifecycle: `docs/exec-plans/active/`에서 `docs/exec-plans/completed/`로 이동 완료
- Close decision:
  - `v1.7.1` 범위는 patch 수준에서 close complete로 본다.
  - 현재 branch/worktree는 그대로 유지하고, 이후 사용자가 merge/PR 여부를 판단할 수 있도록 close summary만 남긴다.
- Tech debt:
  - 즉시 `tech-debt-tracker`에 올릴 blocker는 없다.

## Verification
- Pending during execute.

## Risks / Assumptions
- `/flow` 메인 페이지는 route shell 계약을 유지해야 하므로 builder/canvas 관련 import/동작이 다시 섞이면 안 된다.
- 사용자 커스텀 디자인 방향을 유지하라는 요구가 있으므로, execute는 개선보다 보존을 우선하는 patch여야 한다.
- patch 범위가 시각 요소 중심이더라도 build 및 최소 UI contract 검증은 필요하다.
