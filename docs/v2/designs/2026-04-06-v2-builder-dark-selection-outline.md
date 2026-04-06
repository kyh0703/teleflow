---
feature: builder-dark-selection-outline
status: plan_ready
created_at: 2026-04-06T10:02:00+09:00
---

# Builder Dark Selection Outline

## Goal

- dark mode에서 builder node가 선택됐을 때 dashed outline이 배경에 묻히지 않도록 선택 상태를 더 분명하게 보이게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-06-v2-builder-node-border-selection-alignment.md`
- Existing system facts:
  - 선택된 builder node shell은 현재 `border-dashed border-slate-300 dark:border-slate-700`를 사용한다.
  - 밝은 테마에서는 구분되지만, 어두운 캔버스에서는 `dark:border-slate-700`가 배경과 가까워 선택 상태 확인이 어렵다.
  - 선택 표현은 공용 `NodeShell`에서 처리하므로 command, event, sip instance 노드가 모두 같은 outline treatment를 공유한다.
- User brief:
  - 어두운 화면에서 선택된 dash 영역이 너무 안 보여서, 선택된 것을 바로 확인할 수 있게 색을 바꿔달라.

## Plan Handoff
### Scope for Planning
- `NodeShell`의 selected outline dark mode 색상을 더 높은 대비로 조정한다.
- light mode와 실행 상태 ring, 연결 상태 강조는 그대로 유지한다.
- `NodeShell` 테스트 expectation을 새 dark selection treatment에 맞게 갱신한다.

### Success Criteria
- dark mode에서 선택된 node의 dashed outline이 현재보다 눈에 띈다.
- light mode와 non-selected node 스타일은 의도치 않게 바뀌지 않는다.
- 관련 테스트와 frontend build가 통과한다.

### Non-Goals
- node layout, spacing, typography 변경
- XYFlow 기본 선택 박스 제거 또는 동작 변경
- edge, minimap, toolbar 색상 변경

### Open Questions
- 없음. dark mode selected outline의 대비만 높이는 단일 범위 변경이다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`
- `manual: dark mode /flow/:id 에서 node 선택 시 dashed outline이 배경과 충분히 구분되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Likely sequential dependencies:
  - selection color 조정 후 테스트 expectation을 같은 커밋에서 맞추는 순서가 적절하다.
