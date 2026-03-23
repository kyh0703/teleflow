# Scenario Run Entrypoints Plan

**Goal**
시나리오 실행 진입점을 분리한다. 시나리오 목록 아이템 툴바의 재생 버튼은 저장된 개별 시나리오를 바로 실행하는 용도로 쓰고, 빌더 헤더의 실행 버튼은 제거한다. 현재 선택된 전체 시나리오 실행/중지 토글은 플로우 우측 상단 캔버스 툴바의 아이콘 버튼으로 옮긴다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `frontend/src/features/execution/components/execution-toolbar.tsx`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/execution/types/execution.ts`
- `frontend/src/features/scenario/components/scenario-tree.tsx`
- `frontend/src/features/scenario/builder/components/scenario-builder.tsx`

**Milestone Scope**
- In:
  - header 실행 버튼 제거
  - 캔버스 우측 상단 툴바에 단일 Run/Stop 아이콘 추가
  - 시나리오 목록 row 액션에 개별 실행 버튼 추가
  - execution store에 현재 실행 중인 scenario id 추적 추가
  - 관련 테스트 및 frontend build 검증
- Out:
  - 백엔드 실행 모델 변경
  - 복수 시나리오 동시 실행 지원
  - 설정/콘솔 패널 구조 변경

**Success Criteria**
- 빌더 헤더에는 실행 버튼이 없다.
- 캔버스 우측 상단 툴바에 전체 시나리오 Run/Stop 아이콘이 보인다.
- 시나리오 목록 각 row에서 개별 실행 버튼으로 해당 시나리오를 직접 실행할 수 있다.
- 실행 중인 시나리오 row는 상태에 맞는 아이콘/disable 규칙을 가진다.
- frontend build와 관련 테스트가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-23-scenario-run-entrypoints.md`
- Modify:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Test:
  - `.\\node_modules\\.bin\\vitest.cmd run src/features/scenario/components/scenario-tree.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `npm.cmd --prefix frontend run build`

## Task 1: Move Global Run Control Out Of Header
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- 현재 header에 `ExecutionToolbar`가 있고 Run/Stop이 분리돼 있다.
**Exit criteria:**
- header는 실행 상태에 따라 Run 또는 Stop 의미를 갖는 단일 버튼만 렌더링한다.

- [x] Add active scenario tracking and move the global run/stop control into the canvas toolbar.
  - Files:
    - `frontend/src/features/execution/types/execution.ts`
    - `frontend/src/features/execution/store/execution-store.ts`
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - Run:
    - `npm.cmd --prefix frontend run build`
  - Expected:
    - Header no longer owns a run control, and the canvas toolbar owns the single stateful run/stop icon tied to the active scenario.
  - Verification result:
    - 완료. header에서 `ExecutionToolbar`를 제거했고, 캔버스 우측 상단 툴바에 단일 run/stop 아이콘을 추가했다. 현재 선택된 시나리오가 실행 중이면 stop 아이콘, 아니면 play 아이콘이 보이며, 다른 시나리오가 실행 중이면 비활성화된다.
  - Commit plan:
    - Code commit draft: `feat: (step 1) unify header scenario run toggle`
    - Docs commit draft: `docs: (step 1) record header run toggle verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Task 2: Add Per-Scenario Play Action In Tree
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- execution store can identify which scenario is currently running.
**Exit criteria:**
- scenario rows expose a direct run action without hijacking the current selection.

- [x] Add a row-level play/stop action in the scenario tree.
  - Files:
    - `frontend/src/features/scenario/components/scenario-tree.tsx`
    - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - Run:
    - `.\\node_modules\\.bin\\vitest.cmd run src/features/scenario/components/scenario-tree.test.tsx`
  - Expected:
    - Row action can directly start a saved scenario and stop it when that same scenario is running.
  - Verification result:
    - 완료. 시나리오 목록 row hover action에 실행 버튼을 추가했고, 해당 row가 현재 실행 중이면 `Stop` 아이콘으로 바뀐다. 개별 실행은 현재 선택을 강제로 바꾸지 않고 저장된 시나리오 id로 직접 실행된다.
  - Commit plan:
    - Code commit draft: `feat: (step 2) add scenario tree run action`
    - Docs commit draft: `docs: (step 2) record scenario tree run action verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Integration
- direct execution only
- header and tree actions must share the same execution store status and active scenario id

## Execution Progress Summary
- Completed tasks:
  - Task 1: Move Global Run Control Out Of Header
  - Task 2: Add Per-Scenario Play Action In Tree
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for finish:** yes

## Finish Entry Criteria
- header run control is unified
- scenario tree item action can run a saved scenario directly
- required tests/build have been executed and recorded

## Handoff to Finish
- Verification evidence:
  - `.\\node_modules\\.bin\\vitest.cmd run src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/components/scenario-tree.test.tsx` -> `Test Files 2 passed`, `Tests 9 passed`
  - `npm.cmd --prefix frontend run build` -> `tsc && vite build`, `✓ built in 4.69s`
- Commit list:
  - none in this session
- Docs updated:
  - `docs/exec-plans/active/2026-03-23-scenario-run-entrypoints.md`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Follow-up candidates:
  - if users want it later, differentiate "run selected draft" vs "run saved version" more explicitly in UI copy
