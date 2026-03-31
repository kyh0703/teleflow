---
feature: builder-node-icon-accent
status: plan_ready
created_at: 2026-03-31T15:10:00+09:00
---

# Builder Node Icon Accent

## Goal

- scenario builder의 command/event node에서 category 색은 node 카드 배경과 테두리에서는 제거하고, 아이콘 accent로만 유지한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`가 `tone`별 shell, selected shell, divider, icon class를 함께 적용한다.
  - `command-node.tsx`와 `event-node.tsx`는 각각 `tone="command"`, `tone="event"`를 전달한다.
  - 기존 `builder-node-category-colors` 작업으로 command/event node 카드에도 category tint가 들어가 있다.
- User brief:
  - 커맨드 노드와 이벤트 노드에 넣은 색을 빼고, 저장되는 우리 색은 아이콘 색만 유지하는 쪽이 좋겠다.

## Plan Handoff

### Scope for Planning

- `NodeShell` category tone이 shell 전체에 주는 tint를 제거하고, command/event tone은 icon accent만 유지하도록 조정한다.
- 선택 상태와 실행/에러 강조는 기존 동작을 유지하되 category tint에 기대지 않도록 맞춘다.
- 관련 node shell 테스트를 현재 의도에 맞게 갱신한다.

### Success Criteria

- command/event node 기본 카드가 neutral shell(`bg-card`, 기본 border)로 렌더링된다.
- command/event node 아이콘 컨테이너는 각 category 색을 계속 유지한다.
- node 선택 상태, 실행 상태, validation/error 상태는 기존처럼 보인다.
- 관련 Vitest와 frontend build가 통과한다.

### Non-Goals

- node palette 색상 체계 변경
- SIP Instance node의 색상 정책 재설계
- builder 외 다른 화면의 badge, button, panel 색상 조정

### Open Questions

- 없음. 현재 범위는 node shell tone 적용 축소와 테스트 정리만으로 닫힌다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/*.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/lib/node-category-theme.ts`
- Likely sequential dependencies:
  - tone class 축소 후 테스트 기대값을 같은 의도에 맞춰 갱신해야 한다.
