---
plan: v1-7-2-flow-centered-toolbar-layout
revision: 1
status: verified
branch: feat/v1-7-2-flow-centered-toolbar-layout
created_at: 2026-03-26T15:57:00+09:00
---

# v1.7.2 Flow Centered Toolbar Layout Execution Plan

**Forced Close (2026-03-27)**
- reset 목적의 문서 정리를 위해 verify/finalize 잔여 절차를 건너뛰고 completed로 강제 이동했다.
- 미실행 검증과 남은 follow-up은 새 version에서 다시 판단한다.

**Goal**
`v1.7.2`의 목표는 scenario workspace 상단 제어를 단일 중앙 툴바로 재배치하는 것이다. 기존 `ScenarioBuilder` 상단 헤더는 제거하고, `Canvas` 우측 상단 floating toolbar도 제거한다. 중앙 상단에는 drag/link mode control, 저장 버튼, 실행 버튼만 남겨 사용자가 예시 이미지처럼 핵심 조작만 빠르게 인지하도록 만든다.

**Planning Note (2026-03-26)**
- 이번 plan은 새 기능 추가가 아니라 기존 상단 레이아웃 재구성 patch다.
- source of truth는 [`2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`](D:/Project/sipflow/docs/v1/designs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md)이며, 별도 product spec은 없다.
- 현재 구현은 상단 헤더가 [`scenario-builder.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/scenario-builder.tsx), 우측 상단 toolbar와 중앙 mode 표시가 [`canvas.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/canvas.tsx)에 분산돼 있다.
- 사용자 요청은 `/flow` 메인 페이지가 아니라 `/flow/:id` scenario workspace 상단 레이아웃 변경이다.

**References**
- `docs/AGENTS.md`
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v1/designs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
- `docs/v1/designs/2026-03-26-v1-7-flow-route-and-settings-sip.md`
- `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
- `frontend/src/features/scenario/builder/components/canvas.tsx`
- `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
- `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
- `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`

**Milestone Scope**
- In:
  - `ScenarioBuilder` 상단 헤더 제거
  - `Canvas` 우측 상단 `CanvasToolbar` 제거
  - drag/link mode control, 저장, 실행을 하나의 중앙 상단 툴바로 통합
  - save/run 동작은 유지하고 시각 배치만 변경
  - 관련 builder/canvas 테스트와 milestone 상태 문서 갱신
- Out:
  - `/flow` 메인 페이지 변경
  - `/flow/:id` 라우팅 계약 변경
  - `workspace-layout-store`, `scenario-store` 책임 변경
  - save/run 비즈니스 로직 변경
  - 새 단축키, 새 실행 기능, 새 저장 정책 추가
  - finalize 단계의 completed 이동과 close summary

**Success Criteria**
- [`scenario-builder.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/scenario-builder.tsx)에 기존 텍스트 헤더가 더 이상 렌더되지 않는다.
- [`canvas.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/canvas.tsx)에 우측 상단 `Panel position="top-right"` 기반 toolbar가 더 이상 렌더되지 않는다.
- 중앙 상단에서 drag/link mode 상태 전환, 저장, 실행을 모두 수행할 수 있다.
- 저장 버튼과 실행 버튼은 기존 액션 핸들러에 계속 연결된다.
- scenario workspace가 깨지지 않고 targeted vitest와 frontend build가 통과한다.

**Execution Strategy**
- direct

**Worktree Strategy**
- global isolated worktree for execute closure

**Worktree path used**
- `/Users/kyh0703/.config/worktrees/sipflow/execute-v1-7-2-verify`

**Baseline result**
- PASS — clean worktree created from `e5589c5` (`chore(repo): save pending docs and generated bindings`)
- Setup: `npm --prefix frontend install --no-fund --no-audit` in the isolated worktree, then restored generated `frontend/package-lock.json` drift before docs edits
- Verification baseline from `frontend/` workdir:
  - `npm exec -- vitest run --environment jsdom src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `npm run build`

## Planned Files
- Create:
  - `docs/v1/plans/v1-7-2-flow-centered-toolbar-layout.md`
- Modify:
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - 필요 시 `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
  - 필요 시 `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - 필요 시 `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `docs/v1/designs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Read:
  - `docs/v1/designs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
  - `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
- Test:
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `npm --prefix frontend run build`
- Docs to update:
  - `docs/v1/designs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v1/plans/v1-7-2-flow-centered-toolbar-layout.md`

## Task 1: Collapse the split header and floating toolbar into one centered control bar
**Parallelizable:** No
**Owner:** main implementer
**Write Scope:** `frontend/src/features/scenario/builder/components/scenario-builder.tsx`, `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`, optionally `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
**Read Scope:** `docs/design-docs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`, `frontend/src/features/scenario/builder/components/scenario-builder.tsx`, `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`, `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
**Status:** done
**Entry criteria:**
- `v1.7.2` design doc가 중앙 상단 단일 툴바 방향을 source of truth로 고정한다.
- 기존 상단 헤더와 우측 상단 toolbar가 각각 다른 파일에 흩어져 있다는 구조를 파악했다.
**Exit criteria:**
- 상단 헤더가 제거된다.
- 우측 상단 floating toolbar가 제거된다.
- 중앙 상단 툴바에 mode, save, run만 남는다.
**Integration:**
- mode control은 기존 interaction mode state를 그대로 사용한다.
- save/run은 기존 핸들러를 재사용하고 비즈니스 로직은 바꾸지 않는다.
**Verification:**
- 코드상 `Panel position="top-right"` toolbar 렌더가 제거됐음을 확인한다.
- UI에서 중앙 상단 툴바가 단일 진입점으로 남는다.

- [x] Step 1. Remove the old `ScenarioBuilder` header without touching canvas/editor logic.
  - Files:
    - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - Run:
    - none
  - Expected:
    - 시나리오 이름, save status, 상단 Save 버튼으로 구성된 기존 헤더 div가 제거된다.
    - left sidebar / canvas / properties panel layout은 유지된다.
  - Commit intent:
    - header 레이아웃 책임을 `Canvas` 상단 통합 툴바로 이동한다.
  - Verification result:
    - `scenario-builder.tsx`에서 기존 scenario title/save status/save button 헤더를 제거했고, `ReactFlowProvider` 및 panel layout은 유지했다.
  - Review notes:
    - 헤더 제거 후 불필요해진 import와 save handler 정리가 필요할 수 있다.
  - Notes:
    - `ReactFlowProvider` 경계와 panel layout은 유지한다.

- [x] Step 2. Rebuild the top controls as a centered toolbar inside `Canvas`.
  - Files:
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`
    - 필요 시 `frontend/src/features/scenario/builder/components/mode-indicator.tsx`
  - Run:
    - none
  - Expected:
    - 기존 `Panel position="top-right"` toolbar 렌더가 사라진다.
    - 기존 중앙 `ModeIndicator` 단독 렌더도 사라지고, mode + save + run이 하나의 중앙 상단 툴바로 합쳐진다.
    - undo/redo/delete는 이번 patch에서 상단 툴바에 남지 않는다.
  - Commit intent:
    - 핵심 조작만 남는 중앙 상단 control bar를 만든다.
  - Verification result:
    - `canvas.tsx`에서 우측 상단 `Panel position="top-right"` 렌더를 제거했다.
    - `canvas-toolbar.tsx`를 mode + save + run 전용 중앙 상단 툴바로 재구성했다.
    - 기존 `ModeIndicator` 독립 렌더는 제거했고, `undo/redo/delete`는 상단 툴바에서 제외했다.
  - Review notes:
    - `CanvasToolbar`를 재사용할지, 최소 책임 컴포넌트로 축소할지 execute에서 판단한다.
  - Notes:
    - 사용자 요청에 없는 버튼은 추가하지 않는다.

## Task 2: Verify that save/run/mode behavior still works under the new layout
**Parallelizable:** No
**Owner:** main implementer
**Write Scope:** 테스트 파일 또는 최소한의 관련 컴포넌트 보정 범위
**Read Scope:** `frontend/src/features/scenario/builder/components/canvas.tsx`, `frontend/src/features/scenario/builder/components/scenario-builder.tsx`, 관련 테스트 파일
**Status:** done
**Entry criteria:**
- Task 1의 레이아웃 통합이 반영되어 있다.
**Exit criteria:**
- 저장/실행 핸들러 연결이 유지된다.
- mode toggle이 중앙 툴바에서 계속 동작한다.
- targeted vitest와 build evidence가 남는다.
**Integration:**
- 테스트는 layout patch가 기존 동작 계약을 깨지 않았는지 확인하는 최소 범위로 유지한다.
**Verification:**
- builder/canvas 관련 targeted vitest 통과
- frontend build 통과

- [x] Step 1. Update or add focused tests for the new centered toolbar layout.
  - Files:
    - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
    - 필요 시 `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
  - Run:
    - `npm --prefix frontend exec vitest run -- src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - Expected:
    - 우측 상단 toolbar 대신 중앙 상단 save/run/mode control 계약이 검증된다.
    - 헤더 제거가 테스트 expectation과 충돌하지 않는다.
  - Commit intent:
    - layout patch의 UI contract를 테스트로 고정한다.
  - Verification result:
    - `canvas.test.tsx` mock expectation을 중앙 상단 `CanvasToolbar` 기준으로 갱신했다.
    - `scenario-builder.test.tsx`는 헤더 제거와 직접 충돌하지 않아 추가 수정 없이 유지했다.
  - Review notes:
    - 위치 자체를 픽셀 단위로 고정하지 말고, 렌더 구조와 핵심 액션 존재 여부를 검증한다.
  - Notes:
    - 기존 테스트가 위치 대신 버튼 존재/호출 계약만 본다면 최소 수정으로 끝낸다.

- [x] Step 2. Run build-level verification for the patch.
  - Files:
    - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - 관련 테스트 파일
  - Run:
    - `npm --prefix frontend run build`
  - Expected:
    - 타입/빌드 오류 없이 통과한다.
  - Commit intent:
    - review-ready 상태의 patch evidence를 남긴다.
  - Verification result:
    - `frontend/` workdir에서 `npm exec -- vitest run --environment jsdom src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx` pass (`2` files, `6` tests).
    - `frontend/` workdir에서 `npm run build` pass.
    - 초기 `npm --prefix frontend exec -- vitest ...` 시도는 repo root 기준으로 실행되어 Vite alias resolution이 깨졌고, `frontend/` workdir 재실행으로 환경 이슈를 분리했다.
  - Review notes:
    - 별도 lint/static-analysis script는 `frontend/package.json`에 없다. 이번 plan 범위에서는 targeted vitest + build를 verification evidence로 사용한다.
  - Notes:
    - targeted vitest와 build 둘 다 남겨야 verify 진입이 쉽다.

## Task 3: Align milestone docs and review handoff
**Parallelizable:** No
**Owner:** main implementer
**Write Scope:** `docs/design-docs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`, `docs/project/state.md`, `docs/project/roadmap.md`, active plan 문서
**Read Scope:** 구현 결과와 위 문서들
**Status:** done
**Entry criteria:**
- Task 1~2의 코드 변경과 검증 evidence가 확보되어 있다.
**Exit criteria:**
- `v1.7.2` design/state/roadmap가 구현 상태와 맞게 갱신된다.
- active plan이 verify-ready 상태가 된다.
**Integration:**
- shared docs와 active plan 상태 갱신은 main implementer만 수행한다.
**Verification:**
- 문서가 `v1.7.2 active / execute complete / verify pending` 상태를 반영한다.

- [x] Step 1. Update the patch design doc with any implementation delta.
  - Files:
    - `docs/design-docs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
  - Run:
    - none
  - Expected:
    - execute 결과와 설계 간 차이가 있으면 delta가 문서화된다.
  - Commit intent:
    - 설계와 실제 구현의 간극을 줄인다.
  - Verification result:
    - design doc에 `Execute Delta`와 `Verification Snapshot`을 추가해 실제 구현과 검증 결과를 반영했다.
  - Review notes:
    - `undo/redo/delete` 처리 방침이 바뀌면 반드시 문서에 남긴다.
  - Notes:
    - 차이가 없으면 최소 상태 문구만 보강한다.

- [x] Step 2. Update project state docs and fill verify handoff fields.
  - Files:
    - `docs/project/state.md`
    - `docs/project/roadmap.md`
    - `docs/exec-plans/active/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
  - Run:
    - none
  - Expected:
    - 현재 active milestone이 `v1.7.2`로 반영된다.
    - active plan에 verification evidence, commit evidence, handoff가 채워질 자리가 준비된다.
  - Commit intent:
    - verify/finalize가 바로 이어질 수 있는 상태 문서를 만든다.
  - Verification result:
    - `docs/project/state.md`, `docs/project/roadmap.md`, active plan 문서를 `v1.7.2 verify complete / finalize pending` 상태와 실제 verification evidence 기준으로 갱신했다.
  - Review notes:
    - `v1.7.1 close complete` 상태를 덮어쓰는 대신 `v1.7.2 active`로 자연스럽게 전이해야 한다.
  - Notes:
    - unrelated dirty docs는 건드리지 않는다.

## Integration
- Task 1은 분산된 상단 제어를 중앙 상단 단일 툴바로 합치는 핵심 구현이다.
- Task 2는 이 레이아웃 변경이 save/run/mode 계약을 깨지 않았는지 최소 검증으로 고정한다.
- Task 3은 patch lifecycle을 문서 상태에 반영하고 verify 진입을 준비한다.

## Execution Progress Summary
- Completed tasks:
  - Task 1: scenario workspace 상단 헤더 제거 + 중앙 상단 툴바 통합 구현 완료
  - Task 2: targeted vitest + frontend build verification 완료
  - Task 3: design/state/roadmap/active plan execute evidence 정리 완료
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for verify:** yes

## Verify Entry Criteria
- Task 1~3이 모두 `done` 상태다.
- 중앙 상단 툴바에 mode/save/run만 남는 구현이 코드와 UI에서 확인된다.
- targeted vitest와 `npm --prefix frontend run build` 결과가 plan에 기록돼 있다.
- state/roadmap/active plan 문서가 `v1.7.2` execute 결과를 반영한다.

## Handoff to Verify
- Verification evidence:
  - Worktree path used: `/Users/kyh0703/.config/worktrees/sipflow/execute-v1-7-2-verify`
  - Clean baseline branch point: `e5589c5` (`chore(repo): save pending docs and generated bindings`)
  - `frontend/` workdir: `npm exec -- vitest run --environment jsdom src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx` pass (`2` files, `6` tests)
  - `frontend/` workdir: `npm run build` pass
  - Existing implementation commit on current history: `c0517ec` (`feat(flow): center scenario workspace toolbar`)
- Commit candidates:
  - existing code patch: `c0517ec` (`feat(flow): center scenario workspace toolbar`)
  - verify docs alignment commit
- Docs updated:
  - `docs/design-docs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
- Open review questions:
  - `undo/redo/delete`를 상단에서 제거한 결정이 UX상 허용 가능한지
  - 중앙 상단 툴바가 dark/light theme 모두에서 충분한 대비를 가지는지
  - 전용 lint/static-analysis script 부재를 이 patch 범위에서 수용 가능한지

**Ready for finalize:** yes

## Finalize Entry Criteria
- verify에서 blocker가 없거나 triage가 끝났다.
- active plan에 review summary와 commit evidence가 기록돼 있다.
- `v1.7.2` 범위 밖 follow-up이 분리돼 있다.

## Handoff to Finalize
- Review summary:
<<<<<<<< HEAD:docs/v1/completed/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md
  - `Blocking` 이슈 없음. 중앙 상단 툴바 레이아웃은 코드와 테스트/빌드 결과가 plan 성공 기준을 충족한다.
  - 구현 commit `c0517ec`은 상단 헤더 제거, 우측 상단 toolbar 제거, centered `CanvasToolbar` 도입, 관련 테스트 정렬을 포함한다.
  - verify 단계에서 stale docs를 현재 workspace 기준으로 동기화했고, finalize는 completed 이동과 close summary 작성에 집중하면 된다.
- Commit list:
  - `c0517ec` — `feat(flow): center scenario workspace toolbar`
  - verify docs alignment commit — pending current commit
- Docs updated:
  - `docs/design-docs/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
  - `docs/project/state.md`
  - `docs/project/roadmap.md`
  - `docs/exec-plans/active/2026-03-26-v1-7-2-flow-centered-toolbar-layout.md`
========
  - 2026-03-27 reset 정리 기준으로 강제 종료
- Commit list:
  - none
- Docs updated:
  - completed 이동 예정
>>>>>>>> ff5612c (docs(workflow): reset docs tree for fresh start):docs/v1/completed/v1-7-2-flow-centered-toolbar-layout.md
- Follow-up candidates:
  - `undo/redo/delete`의 대체 진입점 필요 여부
  - 중앙 상단 툴바의 density/tone 추가 polish

## Finalize Summary
- Close path: `2. close 완료 + 현재 상태 유지`
- Finalize result: `v1.7.2`는 close complete로 종료한다.
- Closed scope:
  - `/flow/:id` scenario workspace 상단 centered toolbar
  - 기존 header 제거
  - 기존 우측 상단 floating toolbar 제거
  - mode/save/run 중심 상단 제어 통합
  - `/flow` root hero 재구성
  - scenario create/rename input modal
  - centered toolbar icon-only / single-toggle polish
- Branch/worktree note:
  - 현재 `main` workspace는 유지한다.
  - 현재 workspace 변경은 같은 close unit으로 유지하고, 추가 후속이 생기면 그때 새 patch로 분리한다.
- Tech debt tracker:
  - `docs/exec-plans/tech-debt-tracker.md` 파일이 현재 저장소에 없어 별도 반영은 생략한다.
- Next step proposal:
  - 필요하면 `undo/redo/delete` 대체 진입점이나 추가 density polish만 별도 patch로 분리한다.

## Review Summary
- `Blocking` 이슈 없음.
- 구현은 success criteria를 충족한다: `ScenarioBuilder` 헤더 제거, `Canvas` 우측 상단 toolbar 제거, 중앙 상단 mode/save/run 통합, 기존 save/run 핸들러 연결 유지.
- 검증 증거는 `frontend/` workdir 기준 targeted vitest (`2` files, `6` tests)와 production build pass다.

## Commit Evidence
- Existing implementation commit: `c0517ec` — `feat(flow): center scenario workspace toolbar`
- Verify evidence gathered on current workspace before finalize handoff:
  - `npm exec -- vitest run --environment jsdom src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `npm run build`

## Verification
- Complete during verify.
- Passed:
  - `frontend/`: `npm exec -- vitest run --environment jsdom src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `frontend/`: `npm run build`
- Pending:
  - none

## Risks / Assumptions
- 상단 헤더 제거 후 시나리오 이름과 save status가 완전히 사라지면 정보 밀도가 너무 낮아질 수 있다. 이번 patch는 사용자 요청 우선으로 최소 정보 구조만 남긴다.
- `undo/redo/delete`는 이번 patch에서 상단에서 제외됐고 대체 진입점은 추가하지 않았다. UX feedback이 생기면 follow-up patch로 분리해야 한다.
- `docs/QUALITY_SCORE.md`와 `workflows/verify-work.md`는 현재 저장소에 없다. 이번 verify는 active plan과 실제 테스트/빌드 evidence를 기준으로 진행했다.
