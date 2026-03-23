# Node Properties Selection-Only Plan

**Goal**
- `flow` 우측 `node-properties` 패널이 노드 선택 시에만 보이고, 캔버스 배경 클릭으로 선택이 해제되면 함께 닫히도록 만든다.

**References**
- `docs/AGENTS.md`
- `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
- `frontend/src/features/scenario/builder/components/canvas.tsx`
- `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`

**Success Criteria**
- 선택된 노드가 없으면 우측 properties 패널과 리사이즈 핸들이 렌더링되지 않는다.
- 노드를 선택하면 우측 properties 패널이 다시 나타난다.
- 캔버스 배경 클릭 시 `setSelectedNode(null)` 흐름으로 우측 properties 패널이 닫힌다.
- 관련 테스트와 frontend build가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-23-node-properties-selection-only.md`
- Modify:
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.test.tsx`
- Test:
  - `.\\node_modules\\.bin\\vitest.cmd run src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `npm.cmd --prefix frontend run build`

## Task 1: Render Properties Panel Only For Selected Nodes
**Parallelizable:** No
**Owner:** main implementer
**Status:** done

- [x] Remove the default right-panel layout when no node is selected.
- [x] Keep canvas background deselection as the close trigger for the right panel.
- [x] Update tests to assert render/no-render behavior instead of collapse-only behavior.

## Execution Progress Summary
- Completed tasks:
  - Task 1: Render Properties Panel Only For Selected Nodes
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for finish:** yes

## Verification Evidence
- `.\node_modules\.bin\vitest.cmd run src/features/scenario/builder/components/scenario-builder.test.tsx`
- `npm.cmd --prefix frontend run build`

## Notes
- `Canvas` already cleared selection through `onPaneClick -> setSelectedNode(null)`, so this task only needed the layout to follow selection state.
- `ScenarioBuilder` now omits the right `ResizablePanel` and adjacent handle entirely when no node is selected.
