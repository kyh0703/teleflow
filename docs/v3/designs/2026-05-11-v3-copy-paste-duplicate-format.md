---
feature: copy-paste-duplicate-format
status: plan_ready
created_at: 2026-05-11T10:29:32+09:00
---

# Copy Paste Duplicate Format

## Goal

Flow builder에서 Copy & Paste 시 같은 선택 영역이 두 가지 표시 형태로 중복 생성되는 문제를 수정한다.

## Context / Inputs
- Source docs:
  - docs/STATE.md
  - docs/ROADMAP.md
  - docs/AGENTS.md
- Existing system facts:
  - Flow builder는 `@xyflow/react` 기반이다.
  - custom copy/paste 로직은 `apps/desktop/frontend/src/features/scenario/builder/hooks/use-copy-paste.ts`에 있다.
  - keyboard shortcut wiring은 builder hook 계층에서 처리된다.
- Bug brief:
  - 사용자가 "Copy & Paste 할때 보면 두 식으로 복사가 되거든"이라고 보고했다.
  - 첨부 이미지에서는 pasted nodes가 정상 카드 형태와 compact/secondary 형태처럼 겹쳐 보인다.
- Reproduction:
  - Flow builder에서 여러 node와 edge를 선택한다.
  - keyboard shortcut 또는 toolbar action으로 copy 후 paste를 실행한다.
  - pasted 결과가 한 벌만 생성되는지, 원본/복제본 selection 상태가 일관적인지 확인한다.
- Expected vs Actual:
  - Expected: paste 1회당 선택 영역이 한 벌만 생성되고, 새 node/edge가 기존 node style과 동일하게 렌더된다.
  - Actual: paste 후 같은 logical selection이 두 방식으로 복사된 것처럼 보이며, 중복된 node/edge 또는 selection 렌더가 섞인다.
- Suspected Cause:
  - custom copy/paste와 React Flow/native keyboard copy-paste behavior가 동시에 실행되거나, cloned node data/style/selection state가 완전히 정규화되지 않았을 가능성이 있다.
  - cloned edge/node ID remap 또는 selected state 처리 누락도 겹침/이중 렌더로 보일 수 있다.
- Regression Risk:
  - multi-node copy, selected edge copy, cut, paste offset, undo/redo snapshot 동작이 함께 영향을 받을 수 있다.
  - React Flow keyboard handling을 끄는 경우 기존 delete/select shortcut과 충돌하지 않는지 확인해야 한다.

## Plan Handoff
### Scope for Planning
- copy/paste 관련 hook과 keyboard shortcut wiring을 점검한다.
- paste 1회가 exactly one copied graph를 append하도록 중복 실행 경로를 제거한다.
- cloned node/edge의 transient state를 정규화한다.
  - selected state
  - dragging/resizing/runtime-only fields
  - copied IDs and edge endpoint remap
- copy/paste behavior를 검증하는 focused unit tests를 추가하거나 기존 tests를 보강한다.

### Success Criteria
- copy 후 paste 1회당 copied nodes/edges가 한 벌만 추가된다.
- pasted nodes는 기존 custom node renderer로만 표시되고 compact/secondary duplicate처럼 겹치지 않는다.
- original selection과 pasted selection 상태가 의도대로 유지된다.
- existing cut/delete/undo-redo tests가 깨지지 않는다.

### Non-Goals
- builder visual redesign은 하지 않는다.
- paste position algorithm을 대폭 변경하지 않는다.
- system clipboard cross-app export/import는 추가하지 않는다.
- SIP command/event schema는 변경하지 않는다.

### Open Questions
- 없음. 우선 첨부 이미지 기준으로 duplicate paste/render path 제거에 집중한다.

### Suggested Validation
- `npm --prefix apps/desktop/frontend exec vitest run src/features/scenario/builder/hooks/use-copy-paste.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx`
- `npm --prefix apps/desktop/frontend exec vitest run src/features/scenario/builder`
- manual: Flow builder에서 multi-node selection copy/paste, cut/paste, repeated paste offset, edge copy가 한 벌만 생성되는지 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - copy/paste implementation: `apps/desktop/frontend/src/features/scenario/builder/hooks/use-copy-paste.ts`
  - keyboard shortcut wiring: `apps/desktop/frontend/src/features/scenario/builder/hooks/use-key-binding.ts`, `apps/desktop/frontend/src/features/scenario/builder/hooks/use-shortcut.ts`
  - builder canvas React Flow props: components under `apps/desktop/frontend/src/features/scenario/builder/`
  - tests: matching `*.test.tsx`
- Shared files to avoid touching in parallel:
  - `apps/desktop/frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
  - generated route files
- Likely sequential dependencies:
  - Identify duplicate execution path first, then patch implementation, then update tests.
