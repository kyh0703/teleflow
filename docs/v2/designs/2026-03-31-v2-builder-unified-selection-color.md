---
feature: builder-unified-selection-color
status: plan_ready
created_at: 2026-03-31T22:06:46+09:00
---

# Builder Unified Selection Color

## Goal

- scenario builder에서 `SIP Instance`, `Command`, `Event` node를 선택했을 때 category/icon accent와 무관한 공통 selection 색상으로 보이게 만든다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-builder-node-category-colors.md`
  - `docs/v2/designs/2026-03-31-v2-builder-node-icon-accent.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`가 node tone별 기본 shell과 `selected` 상태 shell class를 함께 결정한다.
  - 현재 selection 강조 일부가 category/icon accent 계열을 따라가서 node 종류마다 선택된 색 인상이 달라진다.
  - `sip-instance-node.tsx`, `command-node.tsx`, `event-node.tsx` 모두 공통 `NodeShell`을 경유하므로 selection affordance는 공통 shell layer에서 닫는 편이 안전하다.
- User brief:
  - 색 인스턴스, 커맨드 노드, 이벤트 노드를 선택했을 때 보이는 선택 색상은 아이콘 색을 굳이 따라가지 않아도 되며, 통일된 selection 표시로 보였으면 좋겠다.

## Plan Handoff

### Scope for Planning

- `NodeShell`의 selected state 시각 규칙을 category tone과 분리해 모든 builder node가 동일한 selection 색상/테두리 체계를 쓰도록 조정한다.
- icon/category accent는 기본 상태 식별용으로 유지하고, 선택 상태에서는 공통 selection signal이 우선 보이도록 정리한다.
- 관련 node shell 및 node-level 테스트 기대값을 새 selection 규칙에 맞게 갱신한다.

### Success Criteria

- `SIP Instance`, `Command`, `Event` node를 선택했을 때 같은 계열의 selection background/border signal이 보인다.
- 선택 상태 색상이 각 node 아이콘 accent 색을 그대로 따라가지 않는다.
- 선택되지 않은 기본 상태에서는 기존 category/icon accent 식별이 유지된다.
- 관련 Vitest와 frontend build가 통과한다.

### Non-Goals

- node palette 색상 체계 변경
- node icon accent 자체 제거 또는 재브랜딩
- running/error/validation 상태 정책 전면 재설계

### Open Questions

- 없음. 현재 범위는 공통 selection shell 조정과 관련 테스트 정리만으로 닫힌다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/*.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
- Likely sequential dependencies:
  - 공통 selection shell 규칙을 먼저 고정한 뒤 node별 테스트 기대값을 같은 의도에 맞춰 갱신해야 한다.
