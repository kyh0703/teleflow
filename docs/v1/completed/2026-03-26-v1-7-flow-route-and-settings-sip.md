# v1.7 Flow Route And Settings SIP Execution Plan

**Goal**
`v1.7`의 목표는 Flow workspace를 시나리오 선택 상태와 분리하고, `/flow`와 `/flow/:id`의 의미를 명확히 나누며, 좌측 패널 상태와 마지막 열린 시나리오 복원 상태를 `workspace-layout-store`로 승격하는 것이다. 동시에 settings 정보 구조를 `/settings/general`, `/settings/sip`, `/settings/media`로 정리해 route 의미와 사용자 용어를 맞춘다.

**Planning Note (2026-03-26)**
- 관련 코드 변경이 현재 워크트리에 이미 일부 들어가 있다.
- 이 plan은 greenfield 구현 계획이 아니라, 현재 변경을 기준 설계에 맞게 정리하고 검증 가능한 단위로 마감하기 위한 active status 문서다.
- `docs/product-specs/active/`에는 아직 `v1.7` 전용 요구사항 문서가 없다. 이번 범위의 source of truth는 design doc과 project state를 우선 사용한다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
- `docs/ARCHITECTURE.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `frontend/src/routes/flow.tsx`
- `frontend/src/routes/flow.index.tsx`
- `frontend/src/routes/flow.$id.tsx`
- `frontend/src/routes/settings.tsx`
- `frontend/src/routes/settings.general.tsx`
- `frontend/src/routes/settings.sip.tsx`
- `frontend/src/routes/settings.media.tsx`
- `frontend/src/layouts/flow-layout.tsx`
- `frontend/src/layouts/app-sidebar.tsx`
- `frontend/src/layouts/settings-layout.tsx`
- `frontend/src/layouts/store/workspace-panel-store.ts`
- `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
- `frontend/src/features/scenario/components/scenario-tree.tsx`
- `frontend/src/features/scenario/store/scenario-store.ts`
- `frontend/src/routeTree.gen.ts`
- `frontend/src/router-types.ts`

**Milestone Scope**
- In:
  - `/flow`를 empty shell, `/flow/:id`를 실제 편집 화면으로 분리
  - 기존 `/flow/scenario`, `/flow/palette` route 제거와 관련 참조 정리
  - `workspace-layout-store`에 `leftPanel`, `lastOpenedScenarioId`, `lastOpenedScenarioName`를 두고 sidebar 동작을 route가 아니라 layout state로 전환
  - `scenario-store`를 dirty/save 같은 편집 세션 상태만 가지도록 축소
  - 시나리오 선택, 이름 변경, 삭제, 사이드바 이동, dirty guard를 새 route/store 계약에 맞게 정렬
  - `/settings/pbx`를 `/settings/sip`로 교체하고 settings navigation/tests/generated route artifacts 정리
  - 관련 frontend 테스트와 문서 상태 갱신
- Out:
  - query 없이 시나리오 이름을 복원하기 위한 새 metadata API 추가
  - settings 내부 도메인 모델의 전면 rename
  - backend SIP 실행 계약 변경
  - 새 UI dependency 추가
  - finalize 단계의 completed 이동과 milestone close summary

**Success Criteria**
- `/flow` 진입 시 builder/canvas는 렌더링되지 않고, scenario tree 또는 palette와 empty shell만 보인다.
- `/flow/:id` 진입 시 기존 ScenarioBuilder 편집 기능이 정상 동작한다.
- sidebar의 Tree/Components 전환은 route 변경 없이 `workspace-layout-store` 상태만 토글한다.
- 마지막으로 연 시나리오 id/name이 persisted state에 저장되고, settings 등 다른 화면에서 flow workspace로 복귀할 때 재사용된다.
- `scenario-store`는 현재 시나리오 id/name을 저장하지 않고, route와 layout store 조합으로 현재 편집 대상을 읽는다.
- `/settings/sip`가 정상 동작하고 `/settings/pbx`에 대한 코드 참조가 제거된다.
- targeted vitest가 통과하고, generated route artifacts가 현재 파일 구조와 일치한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - `frontend/src/routes/flow.$id.tsx`
  - `frontend/src/routes/settings.sip.tsx`
  - `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
- Modify:
  - `frontend/src/routes/flow.tsx`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/index.tsx`
  - `frontend/src/routes/settings.tsx`
  - `frontend/src/routes/settings.general.tsx`
  - `frontend/src/routes/settings.media.tsx`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/settings-layout.tsx`
  - `frontend/src/layouts/app-sidebar.test.tsx`
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - `frontend/src/layouts/flow-layout.test.tsx`
  - `frontend/src/layouts/settings-layout.test.tsx`
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/scenario/store/scenario-store.ts`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/routeTree.gen.ts`
  - `frontend/src/router-types.ts`
  - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - `docs/ARCHITECTURE.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
- Delete:
  - `frontend/src/routes/flow.scenario.tsx`
  - `frontend/src/routes/flow.palette.tsx`
  - `frontend/src/routes/settings.pbx.tsx`
- Read:
  - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - `docs/ARCHITECTURE.md`
  - `docs/project/state.md`
  - `frontend/src/router.tsx`
  - `frontend/src/routeTree.gen.ts`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/features/scenario/store/scenario-store.ts`
  - `frontend/src/layouts/store/workspace-panel-store.ts`
- Test:
  - `frontend/src/layouts/app-sidebar.test.tsx`
  - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - `frontend/src/layouts/flow-layout.test.tsx`
  - `frontend/src/layouts/settings-layout.test.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Docs to update:
  - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - `docs/ARCHITECTURE.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-flow-route-and-settings-sip.md`

## Task 1: Normalize route structure around `/flow` and `/flow/:id`
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- `v1.7` design doc가 `/flow` empty shell + `/flow/:id` editor 구조를 source of truth로 고정했다.
- 기존 route 파일과 generated route artifacts 간 불일치를 정리해야 한다.
**Exit criteria:**
- `/flow`는 empty shell만 렌더링한다.
- `/flow/:id`는 실제 편집 화면만 렌더링한다.
- `/flow/scenario`, `/flow/palette` route 참조가 제거된다.

- [x] Step 1. Audit and finalize the Flow route file layout.
  - Files:
    - `frontend/src/routes/flow.tsx`
    - `frontend/src/routes/flow.index.tsx`
    - `frontend/src/routes/flow.$id.tsx`
    - `frontend/src/routes/index.tsx`
  - Run:
    - `rg -n "/flow/scenario|/flow/palette|/flow/\\$id|/flow/" frontend/src`
  - Expected:
    - root redirect는 `/flow`를 향한다.
    - `/flow` index route는 empty shell을 담당한다.
    - `/flow/$id` route는 `ScenarioBuilder`를 담당한다.
    - legacy flow sub-route 문자열은 제거되거나 test fixture로만 남는다.
  - Commit intent:
    - flow route semantics를 URL 구조에 맞게 단순화한다.
  - Verification result:
    - `rg -n "/flow/scenario|/flow/palette|settings\\.pbx|/settings/pbx" frontend/src` 실행 결과, legacy route 참조는 삭제 파일과 test fixture 외에는 남지 않았다.
    - `/flow`는 사용자가 조정한 empty shell을 유지하고, `/flow/$id`는 editor route로 분리된 상태를 확인했다.
  - Review notes:
    - `/flow/`와 `/flow` trailing slash 처리 일관성 확인 필요
  - Notes:
    - route file 변경 후 generated artifacts 재생성이 필요하다.

- [x] Step 2. Regenerate and align route artifacts.
  - Files:
    - `frontend/src/routeTree.gen.ts`
    - `frontend/src/router-types.ts`
  - Run:
    - `npm --prefix frontend run build`
  - Expected:
    - generated route artifacts가 실제 route file 구조와 일치한다.
    - `/flow/$id`와 `/settings/sip`가 타입에 반영된다.
  - Commit intent:
    - router type/runtime drift를 제거한다.
  - Verification result:
    - `npm --prefix frontend run build` 통과.
    - build 산출물에 `flow.index`, `flow._id`, `settings.sip` chunk가 생성되어 route artifact와 file route 구성이 일치함을 확인했다.
  - Review notes:
    - route generator가 build 과정에서 갱신되는지 확인 필요
  - Notes:
    - build 실패 시 router generation 전용 command를 package.json에서 확인한다.

## Task 2: Move flow workspace selection state to layout store
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 1의 route contract가 `/flow`와 `/flow/:id`로 정리되어야 한다.
- current scenario identity와 panel visibility를 route/store 경계로 재배치해야 한다.
**Exit criteria:**
- `workspace-layout-store`가 left panel과 last opened scenario를 소유한다.
- `scenario-store`는 dirty/save 상태만 유지한다.
- current scenario id/name은 route와 query에서 읽는다.

- [x] Step 1. Finalize persisted workspace layout store fields and selectors.
  - Files:
    - `frontend/src/layouts/store/workspace-panel-store.ts`
  - Run:
    - `rg -n "lastOpenedScenario|leftPanel|workspace-layout-store" frontend/src`
  - Expected:
    - `leftPanel`, `lastOpenedScenarioId`, `lastOpenedScenarioName`가 persisted state에 포함된다.
    - 관련 selector/action 이름이 sidebar와 tree에서 직접 사용할 수 있게 정리된다.
  - Commit intent:
    - flow workspace UI state를 route와 분리한다.
  - Verification result:
    - `workspace-layout-store`에 `leftPanel`, `lastOpenedScenarioId`, `lastOpenedScenarioName` persisted state가 존재함을 확인했다.
    - sidebar/tree가 동일 selector/action 계약을 사용하도록 정렬된 상태를 코드에서 확인했다.
  - Review notes:
    - persisted key rename이 기존 사용자 state와 충돌하지 않는지 확인 필요
  - Notes:
    - store 이름은 design doc 기준 `workspace-layout-store`를 유지한다.

- [x] Step 2. Reduce `scenario-store` to editing-session state only.
  - Files:
    - `frontend/src/features/scenario/store/scenario-store.ts`
    - `frontend/src/features/scenario/hooks/use-current-flow-scenario.ts`
  - Run:
    - `rg -n "scenario-store|currentScenario|scenarioId|scenarioName" frontend/src/features frontend/src/layouts`
  - Expected:
    - `scenario-store`는 `isDirty`, `saveStatus` 등 편집 세션 상태만 가진다.
    - `useCurrentFlowScenario`가 route pathname/query에서 현재 시나리오 정보를 읽는다.
  - Commit intent:
    - 편집 세션 상태와 navigation identity 책임을 분리한다.
  - Verification result:
    - `scenario-store`는 `isDirty`, `saveStatus`와 actions만 유지한다.
    - `useCurrentFlowScenario`가 route pathname/query에서 현재 시나리오를 읽는 구조를 확인했다.
  - Review notes:
    - query 기반 `scenarioName`는 표시 목적이며 source of truth는 아님
  - Notes:
    - builder 내부 로직이 route param 없이 store를 기대하는 지점이 남아 있는지 확인한다.

## Task 3: Rewire sidebar, scenario tree, and editor flow behavior
**Parallelizable:** Yes
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 1, Task 2의 route/store 계약이 적용돼야 한다.
- dirty guard와 last-opened navigation이 새 구조에서 회귀 없이 동작해야 한다.
**Exit criteria:**
- sidebar 버튼이 route가 아닌 layout state를 토글한다.
- scenario tree의 load/rename/delete가 `/flow/:id`와 `/flow`를 일관되게 사용한다.
- `/flow`에서는 builder/canvas가 렌더링되지 않는다.

- [x] Step 1. Update sidebar navigation and dirty guard around the new flow workspace model.
  - Files:
    - `frontend/src/layouts/app-sidebar.tsx`
    - `frontend/src/layouts/app-sidebar.test.tsx`
    - `frontend/src/layouts/app-sidebar-guard.test.tsx`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx`
  - Expected:
    - Tree/Components 버튼은 `toggleLeftPanel()`만 바꾸고 필요 시 `/flow` 또는 `/flow/$id`로 이동한다.
    - dirty 상태에서 workspace 이탈 시 confirm guard가 유지된다.
    - settings 진입은 `/settings/general`을 기본으로 사용한다.
  - Commit intent:
    - 좌측 네비게이션 의미를 URL 선택과 분리한다.
  - Verification result:
    - `D:\Project\sipflow\frontend`에서 `npx vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx` 통과.
    - Tree/Components 버튼과 dirty guard가 새 route/store 계약 아래에서 회귀 없이 동작함을 확인했다.
  - Review notes:
    - last opened scenario가 없을 때 `/flow` fallback이 맞는지 UX 확인 필요
  - Notes:
    - existing tests의 pathname fixture를 새 route 구조에 맞게 바꿔야 한다.

- [x] Step 2. Align scenario tree actions with route-param driven scenario identity.
  - Files:
    - `frontend/src/features/scenario/components/scenario-tree.tsx`
    - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
    - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
    - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - Expected:
    - scenario load 시 `resetScenarioSession()` 후 `/flow/$id?name=...`로 이동한다.
    - rename/delete 후 current route와 persisted last opened scenario가 함께 정리된다.
    - `/flow`에서는 builder/canvas 관련 로직이 불필요하게 실행되지 않는다.
  - Commit intent:
    - 편집 대상 전환을 route 중심으로 재정렬한다.
  - Verification result:
    - `D:\Project\sipflow\frontend`에서 `npx vitest run src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/canvas.test.tsx` 통과.
    - scenario load/rename/delete와 `/flow` root 비선택 상태 동작이 테스트로 검증됐다.
  - Review notes:
    - builder/controller 훅이 route param absent 상태를 안전하게 처리하는지 확인 필요
  - Notes:
    - run/save toolbar가 시나리오 미선택 상태에서 어떻게 보일지 함께 점검한다.

- [x] Step 3. Keep keyboard/editor helpers safe when no scenario is selected.
  - Files:
    - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
    - `frontend/src/features/execution/components/execution-toolbar.tsx`
    - `frontend/src/layouts/flow-layout.tsx`
    - `frontend/src/layouts/flow-layout.test.tsx`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/hooks/use-key-binding.test.tsx src/layouts/flow-layout.test.tsx`
  - Expected:
    - 시나리오 미선택 상태에서는 keyboard shortcut, autosave, execution controls가 안전하게 no-op 또는 disabled 처리된다.
    - `/flow/:id`에서는 기존 동작을 유지한다.
  - Commit intent:
    - selection-free flow root를 실제 안전한 상태로 만든다.
  - Verification result:
    - `D:\Project\sipflow\frontend`에서 `npx vitest run src/features/scenario/builder/hooks/use-key-binding.test.tsx src/layouts/flow-layout.test.tsx` 통과.
    - 시나리오 미선택 상태에서 save/run/shortcut 경로가 guard 또는 disabled 처리되는 현재 계약을 유지함을 확인했다.
  - Review notes:
    - selection-null 상태를 숨기는 임시 fallback이 남아 있지 않은지 확인 필요
  - Notes:
    - 현재 변경이 이미 있다면 테스트 정리 중심으로 마감할 수 있다.

## Task 4: Rename settings route to `/settings/sip` and update docs
**Parallelizable:** Yes
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- settings IA가 `general`, `sip`, `media`로 정리된다는 design decision이 확정되어 있다.
**Exit criteria:**
- `/settings/pbx` 코드 참조가 제거된다.
- settings navigation/tests/generated routes가 `/settings/sip`로 정렬된다.
- docs가 새 route structure를 반영한다.

- [x] Step 1. Replace settings route references and remove the old PBX route file.
  - Files:
    - `frontend/src/routes/settings.sip.tsx`
    - `frontend/src/routes/settings.tsx`
    - `frontend/src/routes/settings.general.tsx`
    - `frontend/src/routes/settings.media.tsx`
    - `frontend/src/layouts/settings-layout.tsx`
    - `frontend/src/layouts/settings-layout.test.tsx`
    - `frontend/src/routes/settings.pbx.tsx`
  - Run:
    - `rg -n "/settings/pbx|settings\\.pbx|/settings/sip" frontend/src`
  - Expected:
    - `/settings/sip`가 settings tab과 route tree에 반영된다.
    - legacy `/settings/pbx` 파일/참조는 제거된다.
  - Commit intent:
    - settings URL과 사용자 용어를 일치시킨다.
  - Verification result:
    - `rg -n "/settings/pbx|settings\\.pbx|/settings/sip" frontend/src` 확인 결과 `/settings/pbx` 활성 참조는 제거됐고 `/settings/sip`만 사용된다.
    - `D:\Project\sipflow\frontend`에서 `npx vitest run src/layouts/settings-layout.test.tsx` 통과.
  - Review notes:
    - deep link 하위 호환이 필요하면 follow-up으로 분리
  - Notes:
    - 이번 범위에서는 redirect 추가보다 코드 참조 제거를 우선한다.

- [x] Step 2. Update architecture and project state after implementation is verified.
  - Files:
    - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
    - `docs/ARCHITECTURE.md`
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
    - `docs/exec-plans/active/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - Run:
    - none
  - Expected:
    - design doc에는 실제 구현과 다른 점이 있으면 delta를 남긴다.
    - architecture/state/roadmap은 `v1.7` active 진행과 구조 변경을 반영한다.
    - active plan에는 execution evidence와 handoff 정보가 누적된다.
  - Commit intent:
    - code와 docs의 상태 차이를 줄인다.
  - Verification result:
    - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`, `docs/ARCHITECTURE.md`, `docs/project/state.md`, `docs/project/roadmap.md`를 현재 구현 상태에 맞게 갱신했다.
    - `/flow` visual shell은 사용자 커스텀 구현을 유지한다는 delta를 design doc에 기록했다.
  - Review notes:
    - milestone close 여부는 finalize 단계에서만 확정
  - Notes:
    - docs update는 구현 완료 후 한번에 처리한다.

## Integration
- Task 1과 Task 2가 먼저 route/store 경계를 고정해야 Task 3의 UI behavior 정리가 안전하다.
- Task 4 Step 1은 Task 1과 병행 가능하지만, generated route artifacts 충돌을 피하려면 최종 regeneration은 한 번만 수행한다.
- builder/controller 쪽 변경과 sidebar/tree 변경이 모두 `useCurrentFlowScenario` 계약을 공유하므로, hook 반환 shape를 먼저 안정화해야 한다.

## Execution Progress Summary
- Completed tasks:
  - Task 1: Flow route structure와 generated artifacts 검증 완료
  - Task 2: workspace layout store / scenario store 책임 분리 확인 완료
  - Task 3: sidebar, scenario tree, builder/editor safety 회귀 검증 완료
  - Task 4: settings `/settings/sip` 정리와 관련 docs update 완료
- In-progress tasks:
  - none
- Open blockers:
  - `v1.7` product spec 문서가 없어 source of truth가 design doc 중심이다.
  - 현재 워크트리가 dirty 상태라 verify에서 unrelated change 분리가 필요할 수 있다.

**Ready for verify:** yes

## Verify Entry Criteria
- Task 1~4의 구현 status가 모두 `done` 또는 verify-ready 상태로 갱신되어 있다.
- `D:\Project\sipflow\frontend` workdir에서 `npx vitest run src/layouts/app-sidebar.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/flow-layout.test.tsx src/layouts/settings-layout.test.tsx src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx` 결과가 기록되어 있다.
- `npm --prefix frontend run build` 결과가 기록되어 있고 route artifacts가 최신이다.
- active plan의 step별 verification result가 채워져 있다.

## Handoff to Verify
- Verification evidence:
  - `D:\Project\sipflow\frontend`에서 targeted vitest 8 files, 24 tests passing
  - `npm --prefix frontend run build` passing
  - `rg -n "/flow/scenario|/flow/palette|settings\\.pbx|/settings/pbx" frontend/src` 결과, legacy active route 참조 제거 확인
- Commit candidates:
  - flow route / workspace state / settings route 정리 코드 변경
  - `v1.7` docs alignment 및 active plan execute evidence
- Docs updated:
  - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - `docs/ARCHITECTURE.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-flow-route-and-settings-sip.md`
- Open review questions:
  - `/flow` empty shell은 사용자 커스텀 구현을 유지했으므로, verify에서는 기능 계약만 검토하고 시각 디테일 차이는 finding으로 보지 않는다
  - `/settings/pbx` deep link 하위 호환이 필요한지 제품 판단 필요

## Review Summary
- Result: pass
- Blocking:
  - none
- Important:
  - `v1.7`에는 별도 product spec 문서가 없어 source of truth가 design doc 중심으로 남아 있다.
  - `/settings/pbx` deep link 하위 호환은 이번 범위 밖이므로 follow-up 판단이 필요하다.
- Suggestion:
  - `useCurrentFlowScenario`의 query 기반 `name` 의존성은 후속 milestone에서 metadata 복원 전략으로 줄이는 편이 낫다.

## Commit Evidence
- Code:
  - `ccf0444` `feat(router): separate flow workspace and settings sip routes`
- Docs:
  - `2e4a2e4` `docs(v1.7): align route design and project state`

**Ready for finalize:** yes

## Finalize Entry Criteria
- verify finding이 없거나 triage가 완료되어 있다.
- 필요한 docs update와 roadmap/state 반영이 완료되어 있다.
- active plan에서 `Ready for verify: yes` 근거와 verify handoff가 채워져 있다.

## Handoff to Finalize
- Review summary:
  - blocker 없이 verify 통과
  - `/flow`는 사용자 커스텀 empty shell을 유지한 채 route/store 계약만 검증 대상으로 삼았다
  - targeted vitest와 frontend build가 모두 통과했다
- Commit list:
  - `ccf0444` `feat(router): separate flow workspace and settings sip routes`
  - `2e4a2e4` `docs(v1.7): align route design and project state`
- Docs updated:
  - `docs/design-docs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
  - `docs/ARCHITECTURE.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-flow-route-and-settings-sip.md`
- Follow-up candidates:
  - `/flow/:id` query의 `name` 제거 여부와 metadata 복원 전략
  - `/settings/pbx` legacy deep link redirect 필요 여부

## Finalize Summary
- Close path: `3. close 완료 + follow-up milestone 필요`
- Active lifecycle: `docs/exec-plans/active/`에서 `docs/exec-plans/completed/`로 이동 완료
- Close decision:
  - `v1.7` 범위 자체는 close complete로 본다.
  - 다만 `name` query 제거와 `/settings/pbx` deep-link 하위 호환은 후속 milestone 또는 별도 patch 판단이 필요하다.
- Tech debt:
  - 이번 범위에서 즉시 `tech-debt-tracker`에 올릴 blocker는 없다.

## Verification
- Pending during execute.

## Risks / Assumptions
- `routeTree.gen.ts`가 수동 수정 파일이 아니라 generated artifact라는 가정으로 plan을 작성한다.
- 현재 dirty worktree에는 `v1.7` 외 변경도 섞여 있을 수 있다. execute 단계에서 unrelated change를 되돌리지 않는다.
- `/flow` empty shell은 selection-null 상태를 명시적으로 보여 주되, 기존 편집 화면을 mount하지 않는 것이 핵심 성공 기준이다.
