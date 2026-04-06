---
feature: builder-selection-visibility
status: plan_ready
created_at: 2026-04-06T13:38:00+09:00
---

# Builder Selection Visibility

## Goal

- scenario builder에서 node와 edge를 클릭했을 때 선택 상태가 바로 인지되도록 selection visibility를 더 명확하게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-06-v2-builder-dark-selection-outline.md`
  - `docs/v2/designs/2026-04-06-v2-builder-node-border-selection-alignment.md`
- Existing system facts:
  - 현재 node selection은 공용 `NodeShell`의 `border-dashed border-slate-300/90 dark:border-slate-400 ring-1 ring-slate-200/70 dark:ring-slate-700/80` 조합으로 표현된다.
  - 현재 edge selection은 `BranchEdge`에서 `selected ? '5 5' : ...` dashed stroke만 추가하고, 기본 stroke color는 `#cbd5e1` 계열이라 밝은 canvas에서 대비가 약하다.
  - node selection styling은 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`와 `node-shell.test.tsx`가 공통 contract를 가진다.
  - edge selection styling은 `frontend/src/features/scenario/builder/edges/branch-edge.tsx`와 `branch-edge.test.tsx`가 공통 contract를 가진다.
- User brief:
  - 첨부한 SIP Instance 예시처럼 node와 edge를 클릭했을 때 선택 상태가 눈에 명확히 들어오지 않는다.
  - 선택된 대상이 더 분명하게 보이도록 개선하고 싶다.

## Plan Handoff
### Scope for Planning
- `NodeShell` selected state의 border, ring, 필요 시 background/accent treatment를 조정해 선택된 node가 현재보다 더 빠르게 식별되게 만든다.
- `BranchEdge` selected state의 stroke color, width, dash treatment를 조정해 선택된 edge가 배경 위에서 더 분명하게 읽히게 만든다.
- 기존 selection 동작 자체는 유지하고, 시각 signal contract만 강화한다.
- 관련 node/edge 테스트 expectation을 새 selection treatment 기준으로 갱신한다.

### Success Criteria
- light mode와 dark mode 모두에서 선택된 node가 현재보다 더 또렷하게 보인다.
- 선택된 edge가 비선택 edge와 한눈에 구분된다.
- node와 edge 선택 UX는 그대로 유지되고, 관련 테스트와 frontend build가 통과한다.

### Non-Goals
- node layout, typography, SIP 정보 구조 변경
- edge routing, label 위치, delete/context menu 동작 변경
- selection 로직, keyboard shortcut, multi-select 동작 변경
- builder 전체 리브랜딩이나 테마 재설계

### Open Questions
- 없음. 현재 범위는 공용 node shell과 branch edge의 selection visual contract만 강화하면 단일 plan으로 닫을 수 있다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/edges/branch-edge.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow/:id 에서 SIP Instance, Command, Event node를 각각 클릭했을 때 선택 상태가 즉시 구분되는지 확인`
- `manual: /flow/:id 에서 edge를 클릭했을 때 비선택 edge와 충분한 대비 차이가 나는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
  - `frontend/src/features/scenario/builder/edges/branch-edge.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - selection interaction 자체를 건드려야 할 경우 관련 flow editor hooks
- Likely sequential dependencies:
  - 기본 방향은 node selection styling과 edge selection styling을 병렬로 나눌 수 있다.
  - 다만 selection contract가 테스트나 canvas integration까지 번지면 visual token을 먼저 고정한 뒤 통합 expectation을 맞추는 순서가 안전하다.
