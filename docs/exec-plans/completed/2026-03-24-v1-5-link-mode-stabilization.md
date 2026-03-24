# v1.5 Link Mode Stabilization Execution Plan

**Goal**
`v1.5`의 첫 실행 항목으로 scenario builder의 node interaction을 `drag` / `link` 모드로 안정화하고, `link` 모드에서 노드 전체를 easy-connect hit area로 사용하는 연결 UX를 고정한다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `docs/design-docs/2026-03-24-v1-5-node-edge-stability.md`
- `docs/product-specs/active/v1.4-core-call-stability.md`

**Milestone Scope**
- In:
  - `Space` 기반 `drag | connect` interaction mode
  - 상단 중앙 mode indicator UI
  - `link` 모드에서 full-node overlay handle 활성화
  - node/edge id 생성 규칙의 공통 util 분리
  - canvas / keybinding / node shell 회귀 테스트 보강
- Out:
  - edge properties 편집 UI
  - node/edge 공통 inspector 상태 모델 통합
  - branch type 선택 UX
  - active spec archive lifecycle 종료

**Success Criteria**
- `drag` 모드에서는 기존처럼 노드 선택/이동이 동작한다.
- `link` 모드에서는 노드 전체를 눌러 source/target 연결을 시작/완료할 수 있다.
- 모드 전환 시 기존 edge 렌더는 사라지지 않는다.
- keybinding, canvas, node shell 변경이 `frontend` build를 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-24-v1-5-link-mode-stabilization.md`
  - `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - `frontend/src/features/scenario/builder/lib/flow-ids.ts`
- Modify:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-copy-paste.ts`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
  - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
  - `docs/project/overview.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/product-specs/active/v1.4-core-call-stability.md`
- Read:
  - `docs/design-docs/2026-03-24-v1-5-node-edge-stability.md`
  - `frontend/src/features/scenario/builder/components/limit-handle.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
- Test:
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
- Docs to update:
  - `docs/project/overview.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/product-specs/active/v1.4-core-call-stability.md`

## Task 1: Implement link mode interaction and overlay handles
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- `v1.5` interaction 방향이 `drag` / `link` 토글로 합의되어 있다.
- full-node easy-connect가 요구사항으로 고정되어 있다.
**Exit criteria:**
- `Space`로 interaction mode를 전환할 수 있다.
- 상단 중앙 mode indicator가 현재 모드를 표시한다.
- `link` 모드에서 노드 전체 overlay handle이 본문 위에서 연결 hit area로 동작한다.

- [x] Step 1. Add interaction mode state to the flow editor controller.
  - Files:
    - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
    - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
  - Run:
    - read-only inspection
  - Expected:
    - flow editor context에서 `interactionMode`와 `setInteractionMode`를 제공한다.
  - Commit intent:
    - editor interaction state를 `drag | connect`로 노출한다.
  - Commit plan:
    - Code commit draft: `feat(01-01): add builder interaction mode state`
    - Docs commit draft: `docs(01-01): record interaction mode execution status`
  - Verification result:
    - 코드 반영 완료. `interactionMode` selector와 action이 context에 연결됨.
  - Commit evidence:
    - Code: covered by `80c5e7f` (`feat(01): stabilize builder link mode interactions`)
    - Docs:
  - Notes:
    - 구현은 완료됐지만 아직 plan 기준 커밋 증거는 비어 있다.

- [x] Step 2. Wire `Space` keybinding and mode-aware canvas behavior.
  - Files:
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - Run:
    - `npm.cmd run build`
  - Expected:
    - `Space`로 `drag <-> connect` 토글
    - `drag` 모드에서 선택/드래그
    - `connect` 모드에서 `connectOnClick` 기반 연결 활성화
  - Commit intent:
    - keyboard-driven interaction mode와 canvas 동작 분기를 추가한다.
  - Commit plan:
    - Code commit draft: `feat(01-02): wire builder keyboard mode toggle`
    - Docs commit draft: `docs(01-02): capture canvas mode verification`
  - Verification result:
    - `2026-03-24`: `frontend` build 통과.
  - Commit evidence:
    - Code: covered by `80c5e7f` (`feat(01): stabilize builder link mode interactions`)
    - Docs:
  - Notes:
    - editable target에서 `Space` 무시 규칙도 포함됨.

- [x] Step 3. Add mode indicator UI and compact blur-styled toolbar treatment.
  - Files:
    - `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - Run:
    - `npm.cmd run build`
  - Expected:
    - canvas 상단 중앙에 단일 toggle mode indicator가 보인다.
    - toolbar와 mode indicator가 같은 blur/opacity 톤을 사용한다.
  - Commit intent:
    - interaction mode를 사용자에게 명확히 드러내는 최소 UI를 추가한다.
  - Commit plan:
    - Code commit draft: `feat(01-03): add builder mode indicator`
    - Docs commit draft: `docs(01-03): note mode indicator UI decisions`
  - Verification result:
    - `2026-03-24`: `frontend` build 통과.
  - Commit evidence:
    - Code: covered by `80c5e7f` (`feat(01): stabilize builder link mode interactions`)
    - Docs:
  - Notes:
    - 세로 indicator -> 좌측 상단 -> 상단 중앙 toggle로 요구사항 변경이 있었음.
    - 현재 소스 기준 최종 UI는 `DRAG` / `LINK` 아이콘 없는 단일 텍스트 toggle이다.

- [x] Step 4. Make full-node overlay handle win over node content in link mode.
  - Files:
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - Run:
    - `npm.cmd run build`
  - Expected:
    - `link` 모드에서 텍스트/summary 위를 눌러도 연결 hit area가 전체 카드로 동작한다.
    - 기존 edge 렌더는 모드 전환과 무관하게 계속 보인다.
  - Commit intent:
    - overlay handle z-order와 pointer-event 충돌을 해결한다.
  - Commit plan:
    - Code commit draft: `fix(01-04): restore full-node link hit area`
    - Docs commit draft: `docs(01-04): note overlay handle verification`
  - Verification result:
    - `2026-03-24`: `frontend` build 통과.
  - Commit evidence:
    - Code: covered by `80c5e7f` (`feat(01): stabilize builder link mode interactions`)
    - Docs:
  - Notes:
    - connect mode에서 본문에 `pointer-events-none`을 주고 overlay z-index를 올림.

- [x] Step 5. Extract flow id helpers and update tests.
  - Files:
    - `frontend/src/features/scenario/builder/lib/flow-ids.ts`
    - `frontend/src/features/scenario/builder/hooks/use-copy-paste.ts`
    - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
    - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - Run:
    - `npm.cmd run build`
  - Expected:
    - 노드/엣지 id 생성 규칙이 공통 util로 분리된다.
    - keybinding / canvas / node shell 테스트 경로가 최신 interaction mode 구조를 반영한다.
  - Commit intent:
    - id 생성 규칙을 한 경로로 모으고 회귀 검증 근거를 남긴다.
  - Commit plan:
    - Code commit draft: `refactor(01-05): centralize flow id helpers`
    - Docs commit draft: `docs(01-05): record regression coverage updates`
  - Verification result:
    - `2026-03-24`: `frontend` build 통과.
    - 사용자 세션 중 `canvas`, `node-shell`, `use-key-binding` 테스트가 통과했다고 확인됨.
  - Commit evidence:
    - Code: covered by `80c5e7f` (`feat(01): stabilize builder link mode interactions`)
    - Docs:
  - Notes:
    - 테스트 실행 로그는 active plan 작성 시점에 별도 재수집하지 않았음.

## Task 2: Record review evidence, docs impact, and close-ready state
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- 구현 diff가 워크트리에 존재한다.
- 최소 build 검증이 수행되었다.
**Exit criteria:**
- 기능 코드 리뷰가 완료되고 근거가 기록된다.
- docs update 대상과 commit evidence가 채워진다.
- `Ready for finish` 여부를 명확히 판정할 수 있다.

- [ ] Step 1. Run code review for the builder interaction diff.
- [x] Step 1. Run code review for the builder interaction diff.
  - Files:
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.ts`
    - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - Run:
    - use `code-review` skill
  - Expected:
    - blocker / regression / missing test 관점의 리뷰 결과가 정리된다.
  - Commit intent:
    - finish 전에 기능 diff의 안정성을 점검한다.
  - Commit plan:
    - Code commit draft: `chore(02-01): record review-ready interaction diff`
    - Docs commit draft: `docs(02-01): add review evidence for link mode work`
  - Verification result:
    - `2026-03-24`: 소스 기준 대조 완료. active plan과 실제 diff를 비교해 현재 구현이 plan 범위를 충족하는지 확인했다.
  - Review evidence:
    - `2026-03-24`: manual review 결과 blocker 없음.
    - `canvas.tsx`: `interactionMode`에 따라 `connectOnClick`, `nodesDraggable`, `nodesConnectable`가 일관되게 분기된다.
    - `node-shell.tsx`: `link` 모드에서 overlay handle이 본문 위를 덮도록 `pointer-events`와 `z-index`가 정리돼 있다.
    - `use-key-binding.ts`: editable target에서 `Space`를 무시해 입력 충돌을 막는다.
  - Review follow-up:
    - 현재 `interactionMode`는 context state다. 이후 builder UI state가 늘어나면 zustand store 분리를 재검토할 수 있다.
  - Commit evidence:
    - Code:
    - Docs: covered by `df123d6` (`docs(02-03): update v1-5 milestone execution docs`)
  - Notes:

- [x] Step 2. Re-run targeted verification and fill evidence.
  - Files:
    - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
    - `frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - Run:
    - `npm.cmd run build`
    - `./node_modules/.bin/vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
  - Expected:
    - builder interaction 관련 build와 targeted tests가 모두 통과한다.
  - Commit intent:
    - finish handoff용 검증 근거를 다시 수집한다.
  - Commit plan:
    - Code commit draft: `test(02-02): verify link mode stabilization`
    - Docs commit draft: `docs(02-02): record verification evidence`
  - Verification result:
    - `2026-03-24`: `npm.cmd run build` 통과.
    - `2026-03-24`: `.\node_modules\.bin\vitest.cmd run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx` 통과.
    - 결과: `3` files passed, `7` tests passed.
  - Commit evidence:
    - Code:
    - Docs: verification evidence committed in `df123d6` (`docs(02-03): update v1-5 milestone execution docs`)
  - Notes:

- [x] Step 3. Update project docs and prepare finish handoff.
  - Files:
    - `docs/project/overview.md`
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
    - `docs/product-specs/active/v1.4-core-call-stability.md`
    - `docs/exec-plans/active/2026-03-24-v1-5-link-mode-stabilization.md`
  - Run:
    - docs inspection
  - Expected:
    - `v1.5` next-step 문맥과 active plan 상태가 일치한다.
    - finish handoff 섹션을 채울 준비가 된다.
  - Commit intent:
    - code completion 상태와 docs narrative를 정렬한다.
  - Commit plan:
    - Code commit draft: `chore(02-03): sync v1-5 execution state`
    - Docs commit draft: `docs(02-03): update v1-5 milestone docs`
  - Verification result:
    - `2026-03-24`: project docs diff 확인 완료.
    - `v2.0` 선행 경로가 제거되고 `v1.5` node/edge stability 선행 경로로 정렬됨.
  - Commit evidence:
    - Code:
    - Docs: covered by `df123d6` (`docs(02-03): update v1-5 milestone execution docs`)
  - Notes:

## Integration
- 병렬 task는 없다.
- close-ready 판정 전에는 Task 2의 review evidence와 verification evidence를 반드시 채운다.
- finish 단계로 넘길 때 이 문서를 source of truth로 사용한다.

## Execution Progress Summary
- Completed tasks:
  - Task 1: 구현 완료 후보 상태
  - Task 2: review / verification / docs alignment 완료
- In-progress tasks:
  - 없음
- Open blockers:
  - active plan의 실제 commit evidence와 close-ready 판정은 마지막 정리 커밋이 한 번 더 필요하다.

**Ready for finish:** yes

## Finish Entry Criteria
- builder interaction diff에 대한 코드 리뷰가 완료된다.
- `frontend` build와 targeted vitest 결과가 다시 수집된다.
- active plan의 `Verification result`, `Review evidence`, `Commit evidence`가 채워진다.
- docs update 대상이 구현 상태와 일치하도록 정리된다.

## Handoff to Finish
- Verification evidence:
  - `2026-03-24`: `npm.cmd run build` 통과
  - `2026-03-24`: targeted vitest `3 files / 7 tests` 통과
- Commit list:
  - `80c5e7f` — `feat(01): stabilize builder link mode interactions`
  - `df123d6` — `docs(02-03): update v1-5 milestone execution docs`
- Docs updated:
  - `docs/design-docs/2026-03-24-v1-5-node-edge-stability.md`
  - `docs/project/overview.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/product-specs/active/v1.4-core-call-stability.md`
- Follow-up candidates:
  - builder interaction state의 zustand store 분리 여부 검토
  - edge property inspector work for later `v1.5` phases

## Verification
- `2026-03-24`: `npm.cmd run build`
- `2026-03-24`: `.\node_modules\.bin\vitest.cmd run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
- 결과:
  - `canvas.test.tsx` 통과
  - `node-shell.test.tsx` 통과
  - `use-key-binding.test.tsx` 통과

## Risks / Assumptions
- 이번 plan은 구현 이전이 아니라 구현 이후에 작성된 retroactive active plan이다.
- 따라서 일부 step은 `done`이지만 commit evidence는 아직 비어 있다.
- 따라서 execute 마감 시점에 active plan의 commit evidence를 추가 기록하는 마지막 문서 커밋이 한 번 더 필요했다.
- `link` 모드 overlay hit area는 현재 `node-shell.tsx`의 pointer-event 제어에 의존한다.
