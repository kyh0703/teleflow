# v1.6 Command Number-First Execution Plan

**Goal**
`v1.6`의 첫 실행 항목으로 기존 Command 계약을 number-first 모델로 전환한다. `MakeCall`과 `BlindTransfer`는 공식 입력을 `number: string`으로 통일하고, `Answer`/`Release`/`Hold`/`Retrieve`는 별도 Properties가 없는 문맥 노드로 정리한다. 구현은 기존 시나리오를 즉시 깨지 않도록 legacy fallback을 유지하되, 새 저장/편집 경로는 `number`만 쓰게 만든다.

**Planning Note (2026-03-25)**
- `number`는 숫자형 타입이 아니라 field name이다.
- 실제 값 타입은 `string`이며, 숫자 중심 식별자를 담되 `_`를 포함할 수 있다.
- 예: `4300`, `4300_1`
- 이번 문서 갱신은 semantic clarification만 반영한 것이다. code execution status는 아직 바꾸지 않는다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `docs/product-specs/active/v1.6-command-number-first.md`
- `docs/design-docs/2026-03-24-v1-6-command-number-first.md`
- `docs/ARCHITECTURE.md`
- `README.md`
- `frontend/src/features/scenario/builder/types/scenario.ts`
- `frontend/src/features/scenario/builder/components/properties-panel.tsx`
- `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
- `frontend/src/features/scenario/builder/lib/validation.ts`
- `internal/engine/graph.go`
- `internal/engine/executor.go`
- `internal/engine/instance_manager.go`

**Milestone Scope**
- In:
  - `MakeCall` / `BlindTransfer` 공식 입력을 `number`로 전환
  - builder에서 number 입력용 combobox-style UI 추가
  - `Answer` / `Release` / `Hold` / `Retrieve`의 editable Properties 제거
  - backend parser / executor / target resolution을 number-first 계약에 맞게 조정
  - 기존 `targetUri` / `targetUser` / `targetHost` 시나리오에 대한 legacy fallback 유지
  - frontend / backend 회귀 테스트와 docs alignment 갱신
- Out:
  - `Answer after Incoming` 그래프 의미 validation 구현
  - 신규 Command 타입 추가
  - `MuteTransfer` 입력 모델 변경
  - active plan `completed/` 이동과 milestone close summary
  - 새 npm dependency 추가

**Success Criteria**
- 새로 생성되거나 편집된 `MakeCall` / `BlindTransfer` 노드는 `number`만 저장한다.
- `number`는 숫자형으로 coercion하지 않고 string 그대로 유지되며, `_`를 포함한 값도 허용한다.
- `MakeCall` / `BlindTransfer`는 같은 시나리오의 SIP Instance DN 추천과 직접 입력을 모두 지원한다.
- `Answer` / `Release` / `Hold` / `Retrieve` 선택 시 editable Properties form이 나타나지 않는다.
- `MakeCall`은 `number`가 local DN이면 기존 loopback route를 사용하고, 외부 번호면 source SIP Instance의 PBX 설정으로 outbound SIP URI를 만든다.
- `BlindTransfer`도 동일한 number resolution 규칙을 사용한다.
- old scenario의 `targetUri` / `targetUser` / `targetHost`는 실행 시 fallback으로 계속 동작한다.
- `frontend` build, targeted vitest, `go test ./internal/engine/...`가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-24-v1-6-command-number-first.md`
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/lib/command-number.test.ts`
  - `frontend/src/features/scenario/builder/components/properties/number-combobox.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`
- Modify:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/properties-panel.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/graph_test.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/integration_test.go`
  - `docs/design-docs/2026-03-24-v1-6-command-number-first.md`
  - `docs/ARCHITECTURE.md`
  - `README.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
- Read:
  - `docs/product-specs/active/v1.6-command-number-first.md`
  - `docs/design-docs/2026-03-24-v1-6-command-number-first.md`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`
  - `internal/engine/instance_manager_test.go`
- Test:
  - `frontend/src/features/scenario/builder/lib/command-number.test.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `internal/engine/graph_test.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/instance_manager_test.go`
  - `internal/engine/integration_test.go`
- Docs to update:
  - `docs/design-docs/2026-03-24-v1-6-command-number-first.md`
  - `docs/ARCHITECTURE.md`
  - `README.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-24-v1-6-command-number-first.md`

## Task 1: Convert builder schema and properties UX to number-first
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- `v1.6` active spec와 design doc이 `number` 계약을 source of truth로 고정했다.
- no-new-dependency rule을 지키면서 combobox-style UI를 구현해야 한다.
**Exit criteria:**
- frontend command data model이 `number`를 공식 입력으로 사용한다.
- `MakeCall` / `BlindTransfer` 편집 UI가 `number`로 통일된다.
- `Answer` / `Release` / `Hold` / `Retrieve`는 editable Properties form을 렌더링하지 않는다.

- [x] Step 1. Add a frontend normalization helper for number-first command data.
  - Files:
    - `frontend/src/features/scenario/builder/types/scenario.ts`
    - `frontend/src/features/scenario/builder/lib/command-number.ts`
    - `frontend/src/features/scenario/builder/lib/command-number.test.ts`
    - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/lib/command-number.test.ts`
  - Expected:
    - `CommandNodeData`에 `number?: string`이 추가된다.
    - `number`는 숫자형으로 coercion하지 않는다.
    - `4300`, `4300_1` 같은 값이 모두 유효한 string identifier로 취급된다.
    - helper가 공식 표시값 우선순위를 `number -> MakeCall legacy targetUri -> BlindTransfer legacy targetUser`로 통일한다.
    - legacy MakeCall `targetUri`는 표시용으로만 number를 추출한다. `sip:200@example.com`은 `200`, raw `200`은 그대로 유지한다.
    - legacy BlindTransfer는 표시용 fallback으로 `targetUser`만 사용하고 `targetHost`는 summary에 포함하지 않는다.
  - Commit intent:
    - builder가 old/new command target schema를 한 경로에서 읽게 만든다.
  - Commit plan:
    - Code commit draft: `Adopt a single number-first view model for command targets`
    - Docs commit draft: `Record the normalized command target contract in execution evidence`
  - Verification result: `npm exec vitest run -- src/features/scenario/builder/lib/command-number.test.ts` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - 실제 커밋 메시지는 Lore trailer format을 따른다.

- [x] Step 2. Implement a no-new-dependency number combobox and wire MakeCall / BlindTransfer to it.
  - Files:
    - `frontend/src/features/scenario/builder/components/properties/number-combobox.tsx`
    - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
    - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - Expected:
    - `number-combobox.tsx`는 existing `Input` 기반 자유 입력과 DN 추천 목록을 함께 제공한다.
    - 추천 목록은 현재 canvas의 non-empty SIP Instance DN을 dedupe한 뒤 그대로 노출한다.
    - `MakeCall` / `BlindTransfer` 수정 시 `onUpdate({ number, targetUri: undefined, targetUser: undefined, targetHost: undefined })` 경로로 write-through normalization을 수행한다.
    - 새 dependency(`cmdk`, `@radix-ui/react-popover`)는 추가하지 않는다.
  - Commit intent:
    - `number` 편집 UX를 현재 UI 스택 안에서 일관되게 제공한다.
  - Commit plan:
    - Code commit draft: `Replace URI-based command target editors with number-first inputs`
    - Docs commit draft: `Capture number-combobox implementation constraints`
  - Verification result: `npm exec vitest run -- src/features/scenario/builder/components/properties/command-properties.test.tsx` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - exact shadcn combobox dependency 추가 대신, combobox-style interaction만 구현한다.

- [x] Step 3. Remove editable Properties forms from inputless commands and align summaries.
  - Files:
    - `frontend/src/features/scenario/builder/components/properties-panel.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
    - `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/components/properties-panel.test.tsx`
  - Expected:
    - `Answer`, `Release`, `Hold`, `Retrieve` 선택 시 `CommandProperties` form이 렌더링되지 않는다.
    - side panel은 blank form 대신 “No editable properties” 성격의 read-only state를 보여 주고, `Assigned SIP Number`만을 property처럼 편집시키지 않는다.
    - command card summary는 `MakeCall` / `BlindTransfer` 모두 normalized `number`를 사용한다.
  - Commit intent:
    - 입력이 없는 Command를 설정 노드가 아니라 문맥 노드로 드러낸다.
  - Commit plan:
    - Code commit draft: `Hide editable properties for context-only command nodes`
    - Docs commit draft: `Record no-properties command behavior in plan evidence`
  - Verification result: `npm exec vitest run -- src/features/scenario/builder/components/properties-panel.test.tsx` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - `Answer after Incoming` validation은 여기서 구현하지 않는다.

## Task 2: Refactor backend parsing and target resolution around `number`
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 1에서 frontend의 공식 입력 모델이 `number`로 정리됐다.
- backend는 old scenario를 즉시 깨지 않도록 fallback 경로를 유지해야 한다.
**Exit criteria:**
- backend parser가 `number`를 공식 필드로 읽는다.
- `MakeCall` / `BlindTransfer`가 source instance 기준 number resolution을 사용한다.
- legacy `targetUri` / `targetUser` / `targetHost` scenario도 fallback으로 계속 실행 가능하다.

- [x] Step 1. Add `number` to the graph model and preserve legacy parse fallback.
  - Files:
    - `internal/engine/graph.go`
    - `internal/engine/graph_test.go`
    - `internal/engine/integration_test.go`
  - Run:
    - `go test ./internal/engine/... -run 'TestParseScenario|TestIntegration_V1_0_MakeCallAnswerRelease_Parse'`
  - Expected:
    - `GraphNode`에 `Number string`을 추가한다.
    - `MakeCall` / `BlindTransfer`는 `number`를 우선 읽는다.
    - `MakeCall`은 `number`가 없으면 legacy `targetUri`를 fallback으로 보존한다.
    - `BlindTransfer`는 `number`가 없으면 legacy `targetUser` / `targetHost`를 fallback으로 보존한다.
    - old fixture를 한 번에 전부 마이그레이션하지 않고 parser-level fallback으로 유지한다.
  - Commit intent:
    - parser가 새 계약과 legacy scenario를 동시에 감당하게 만든다.
  - Commit plan:
    - Code commit draft: `Parse number-first command targets with explicit legacy fallback`
    - Docs commit draft: `Document parser fallback decisions for v1.6`
  - Verification result: `go test ./internal/engine/... -run "TestParseScenario|TestIntegration_V1_0_MakeCallAnswerRelease_Parse"` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - untouched legacy scenario가 저장만으로 자동 rewrite되지는 않는다.

- [x] Step 2. Introduce source-instance outbound number resolution.
  - Files:
    - `internal/engine/instance_manager.go`
    - `internal/engine/instance_manager_test.go`
  - Run:
    - `go test ./internal/engine/... -run 'TestResolveTarget|TestResolveOutboundNumber'`
  - Expected:
    - `ResolveOutboundNumber(sourceInstanceID, number string)` helper를 추가한다.
    - resolution precedence는 아래 순서로 고정한다:
      1. trim 후 empty면 에러
      2. managed local DN과 일치하면 기존 loopback local URI 반환
      3. local DN이 아니면 source instance의 `PBXHost` / `PBXPort` / `PBXTransport`로 `sip:<number>@<pbxHost>[:<pbxPort>][;transport=tcp]` 생성
      4. source instance에 `PBXHost`가 없으면 “external number requires PBX host” 류의 에러 반환
    - 기존 `ResolveTarget`는 MakeCall legacy `targetUri` fallback 전용으로만 남긴다.
  - Commit intent:
    - local DN dial과 외부 번호 dial을 source endpoint 기준으로 분리한다.
  - Commit plan:
    - Code commit draft: `Resolve outbound command targets from numbers and source PBX config`
    - Docs commit draft: `Record outbound number resolution precedence`
  - Verification result: `go test ./internal/engine/... -run "TestResolveTarget|TestResolveOutboundNumber"` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - user-facing 입력은 여전히 번호 문자열이고 URI 규칙은 내부 구현으로 숨긴다.

- [x] Step 3. Move MakeCall and BlindTransfer execution to the number-first path.
  - Files:
    - `internal/engine/executor.go`
    - `internal/engine/executor_test.go`
  - Run:
    - `go test ./internal/engine/... -run 'TestExecuteMakeCall|TestExecuteBlindTransfer|TestExecuteCommand_BlindTransferSwitch'`
  - Expected:
    - `executeMakeCall`은 `node.Number`가 있으면 `ResolveOutboundNumber(instanceID, node.Number)`를 사용한다.
    - `executeMakeCall`은 `node.Number`가 없을 때만 legacy `targetUri` fallback으로 기존 `ResolveTarget` 경로를 사용한다.
    - `executeBlindTransfer`는 `node.Number`가 있으면 outbound number resolution 결과 URI로 REFER를 보낸다.
    - `executeBlindTransfer`는 `node.Number`가 없을 때만 legacy `targetUser` / `targetHost` 조합을 사용한다.
    - success / failure logs는 `target URI`보다 `number` 중심 문구를 우선 사용한다.
  - Commit intent:
    - 실행기에서 새 계약을 공식 경로로 승격한다.
  - Commit plan:
    - Code commit draft: `Execute MakeCall and BlindTransfer from number-first targets`
    - Docs commit draft: `Capture executor migration and fallback evidence`
  - Verification result: `go test ./internal/engine/... -run "TestExecuteBlindTransfer|TestExecuteCommand_BlindTransferSwitch"` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - `MuteTransfer`는 이 단계에서 수정하지 않는다.

## Task 3: Lock regression coverage and reconcile docs with implemented behavior
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- Task 1과 Task 2가 code-complete 상태다.
- 구현된 resolution precedence와 fallback 규칙이 분명하다.
**Exit criteria:**
- frontend / backend 회귀 테스트가 추가 또는 갱신된다.
- docs가 실제 구현 규칙과 일치한다.
- active plan에 verification result와 close-ready 판단 근거가 채워진다.

- [x] Step 1. Update frontend validation to require `number` without pulling in future graph-semantic rules.
  - Files:
    - `frontend/src/features/scenario/builder/lib/validation.ts`
    - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/lib/validation.test.ts`
  - Expected:
    - `MakeCall` validation 에러가 `requires number`로 바뀐다.
    - `BlindTransfer` validation도 단일 `number` requirement로 바뀐다.
    - `MuteTransfer` validation은 그대로 유지된다.
    - `Answer after Incoming`나 다른 graph-semantic rule은 추가하지 않는다.
  - Commit intent:
    - 현재 milestone 범위만 validation에 반영한다.
  - Commit plan:
    - Code commit draft: `Align builder validation with the number-first command contract`
    - Docs commit draft: `Record explicit validation deferments for v1.6`
  - Verification result: `npm exec vitest run -- src/features/scenario/builder/lib/validation.test.ts` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - 후속 semantic validation은 별도 active plan 후보로 남긴다.

- [x] Step 2. Reconcile docs with the implemented fallback and PBX routing rules.
  - Files:
    - `docs/design-docs/2026-03-24-v1-6-command-number-first.md`
    - `docs/ARCHITECTURE.md`
    - `README.md`
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
    - `docs/exec-plans/active/2026-03-24-v1-6-command-number-first.md`
  - Run:
    - read-only diff review
  - Expected:
    - docs에 “local DN 우선, external number는 source PBX config 사용”이 실제 구현과 같은 표현으로 정리된다.
    - no-properties Command 집합이 문서마다 동일하다.
    - legacy fallback은 문서에서 compatibility note로만 남고 공식 입력 계약으로 승격되지 않는다.
  - Commit intent:
    - source-of-truth와 구현 디테일을 다시 일치시킨다.
  - Commit plan:
    - Code commit draft: `Keep docs aligned with the implemented number-first command path`
    - Docs commit draft: `Update v1.6 docs after number-first implementation`
  - Verification result: design doc / ARCHITECTURE / README / state / roadmap / active plan을 구현 결과 기준으로 갱신
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - state/roadmap는 implementation progress와 next step만 최소 수정한다.

- [x] Step 3. Run the final verification set and fill close-ready evidence.
  - Files:
    - `docs/exec-plans/active/2026-03-24-v1-6-command-number-first.md`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/lib/validation.test.ts`
    - `npm --prefix frontend run build`
    - `go test ./internal/engine/...`
    - `go test ./internal/binding/... ./internal/pkg/eventhandler/...`
  - Expected:
    - frontend targeted tests 통과
    - frontend build 통과
    - engine test suite 통과
    - binding / eventhandler suite 통과
    - active plan의 `Verification result`, `Commit evidence`, `Ready for finish` 필드가 채워진다
  - Commit intent:
    - finish가 별도 해석 없이 close-ready를 판정할 수 있게 만든다.
  - Commit plan:
    - Code commit draft: `Prove the v1.6 number-first command path with regression checks`
    - Docs commit draft: `Record final verification evidence for v1.6`
  - Verification result:
    - `npm exec vitest run -- src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/lib/validation.test.ts` 통과
    - `npm run build` 통과
    - `go test ./internal/engine/...` 통과
    - `go test ./internal/binding/... ./internal/pkg/eventhandler/...` 통과
  - Commit evidence:
    - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
    - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
  - Notes:
    - 실패 시 finish로 넘기지 않고 execute 단계에서 원인 정리 후 재검증한다.

## Integration
- Task 1과 Task 2는 `number` field 이름, legacy fallback 규칙, summary 문구를 공유하므로 순차 실행한다.
- frontend는 새 `number`를 쓰지만 old scenario data는 backend fallback으로 계속 읽히도록 유지한다.
- docs update는 구현이 확정된 뒤 한 번만 수행한다. 구현 전 문서 변경으로 code/doc drift를 만들지 않는다.
- no-new-dependency rule 때문에 shadcn combobox exact stack 대신 local combobox-style component를 사용한다.

## Execution Progress Summary
- Completed tasks:
  - Task 1: builder schema / number combobox / context-only command properties 정리 완료
  - Task 2: graph parser / outbound number resolution / executor number-first 경로 전환 완료
  - Task 3: validation / docs / regression verification evidence 정리 완료
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for verify:** yes
**Ready for finalize:** yes
**Ready for finish:** yes

## Finish Entry Criteria
- `MakeCall` / `BlindTransfer`가 `number` 공식 입력을 사용한다.
- `Answer` / `Release` / `Hold` / `Retrieve`는 editable Properties 없이 동작한다.
- old scenario fallback이 parser/executor 테스트로 증명된다.
- final verification 4종이 모두 통과한다.
- docs와 active plan의 evidence 필드가 채워진다.

## Handoff to Verify
- Verification evidence:
  - frontend targeted vitest: pass
  - `npm run build` in `frontend/`: pass
  - `go test ./internal/engine/...`: pass
  - `go test ./internal/binding/... ./internal/pkg/eventhandler/...`: pass
- Commit list:
  - `fc3c0e9` `feat: adopt number-first command targets`
  - `9378d14` `docs: record v1.6 verify handoff`
- Docs updated:
  - `docs/design-docs/2026-03-24-v1-6-command-number-first.md`
  - `docs/ARCHITECTURE.md`
  - `README.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-24-v1-6-command-number-first.md`
- Follow-up candidates:
  - `Answer after Incoming` semantic validation
  - untouched legacy scenario auto-migration on save
  - `MuteTransfer` / transfer family semantics review after number-first rollout

## Review Summary
- Blocking 이슈 없음. number-first 입력 계약, context-only command UX, backend fallback 규칙이 plan success criteria와 일치한다.
- 필수 검증 4종은 모두 통과했다: frontend targeted vitest, frontend build, `go test ./internal/engine/...`, `go test ./internal/binding/... ./internal/pkg/eventhandler/...`.
- 저장소에는 `frontend/src/routeTree.gen.ts`, `frontend/wailsjs/...`, `go.mod` 등 이번 작업과 무관한 기존 dirty 파일이 남아 있다. 이번 verify 커밋에는 포함하지 않았다.
- `docs/QUALITY_SCORE.md`와 `workflows/verify-work.md`는 저장소에 없었다. verify 판단은 active plan과 실제 검증 결과 기준으로 진행했다.

## Handoff to Finalize
- Close readiness: 현재 milestone 범위는 구현/검증/문서 정렬까지 완료되어 close 판단이 가능하다.
- Recommended close path: close 완료 + follow-up milestone 필요
- Reason:
  - 현재 scope인 number-first 전환은 닫을 수 있다.
  - follow-up candidate로 남긴 `Answer after Incoming` semantic validation, legacy auto-migration on save, transfer family review는 별도 milestone/plan이 더 적절하다.
- Commit evidence:
  - Code: `fc3c0e9` (`feat: adopt number-first command targets`)
  - Docs: `9378d14` (`docs: record v1.6 verify handoff`)
- Remaining non-blocking context:
  - unrelated dirty worktree files remain outside this milestone
  - verify helper docs (`docs/QUALITY_SCORE.md`, `workflows/verify-work.md`) are missing from repo

## Verification
- contract grep:
  - `rg -n "number|targetUri|targetUser|targetHost" frontend/src/features/scenario/builder internal/engine README.md docs/ARCHITECTURE.md docs/design-docs/2026-03-24-v1-6-command-number-first.md`
- frontend:
  - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/lib/validation.test.ts`
  - `npm --prefix frontend run build`
- backend:
  - `go test ./internal/engine/...`
  - `go test ./internal/binding/... ./internal/pkg/eventhandler/...`

## Risks / Assumptions
- 외부 번호는 source SIP Instance의 PBX 설정으로 라우팅하는 것이 현재 서비스 모델과 가장 잘 맞는다고 가정한다.
- new dependency를 추가하지 않으므로 combobox는 shadcn exact implementation이 아니라 local combobox-style component가 된다.
- old scenario 자동 rewrite는 이번 단계에서 하지 않는다. 대신 parser/executor fallback과 editor write-through normalization으로 전환한다.
- `Answer after Incoming` 같은 semantic validation은 이번 plan에서 구현하지 않는다.
## Finalize Summary
- Finalized on: 2026-03-25
- Close path: close complete + follow-up milestone required
- Outcome:
  - `MakeCall` / `BlindTransfer` number-first contract, backend fallback, context-only command property hiding, and the current shadcn/Base UI combobox-based number picker are closed within this milestone.
  - verify and finalize handoff evidence are sufficient for lifecycle closure.
- Follow-up scope:
  - `Answer after Incoming` semantic validation
  - untouched legacy scenario auto-migration on save
  - transfer family semantics review including `MuteTransfer`
- Lifecycle notes:
  - move this plan from `docs/exec-plans/active/` to `docs/exec-plans/completed/`
  - no dedicated `docs/exec-plans/tech-debt-tracker.md` exists in the repo, so follow-up items remain recorded here as milestone candidates
