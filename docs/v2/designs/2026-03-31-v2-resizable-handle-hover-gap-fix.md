---
feature: resizable-handle-hover-gap-fix
status: plan_ready
created_at: 2026-03-31T22:20:00+09:00
---

# Resizable Handle Hover Gap Fix

## Goal

- 공용 resizable handle이 hover/focus일 때만 표시되고, separator hit area 때문에 패널 사이에 패딩처럼 보이는 공백이 생기지 않도록 조정한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-31-v2-resizable-handle-flush-alignment.md`
  - `docs/v2/designs/2026-03-31-v2-flow-console-resize-handle-width.md`
- Existing system facts:
  - `frontend/src/components/ui/resizable.tsx`의 `ResizableHandle`은 horizontal/vertical 양쪽 split에서 공용 separator로 재사용된다.
  - 현재 separator root가 `h-3` 또는 `w-3` hit area를 실제 레이아웃 공간으로 차지해 panel 경계 사이에 빈 띠처럼 보인다.
  - indicator는 기본 상태에서도 `opacity-70`이라 hover 전에도 계속 보이며, console 상단에서는 이 때문에 파란 handle과 공백이 항상 노출된다.
- User brief:
  - resizable handle은 hover일 때만 보여야 하는데 계속 보인다.
  - console 근처에 패딩이 있는 것처럼 보이는 공백도 없애서 패널이 더 붙어 보이게 해달라.

## Plan Handoff
### Scope for Planning
- 공용 `ResizableHandle`의 hit area가 레이아웃 간격을 벌리지 않도록 orientation별 음수 margin 또는 동등한 오버랩 방식으로 바꾼다.
- indicator는 기본 상태에서 숨기고 hover/focus/drag affordance일 때만 보이도록 조정한다.
- orientation별 class contract를 `resizable.test.tsx`에서 고정해 같은 회귀를 막는다.

### Success Criteria
- resizable handle indicator가 기본 상태에서는 보이지 않고 hover/focus 시에만 나타난다.
- horizontal/vertical split 모두 패널 사이에 separator 높이/너비만큼 빈 띠가 남지 않는다.
- flow console 상단이 handle 때문에 떠 보이지 않고 경계가 더 붙어 보인다.
- 관련 Vitest와 frontend build가 통과한다.

### Non-Goals
- panel size 정책이나 drag behavior 변경
- flow console 탭/로그 헤더 자체의 레이아웃 재설계
- handle 색상 체계 전면 재작업

### Open Questions
- 없음. 공용 separator의 visibility와 layout footprint 조정으로 범위가 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/components/ui/resizable.tsx`
  - `frontend/src/components/ui/resizable.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/components/ui/resizable.tsx`
- Likely sequential dependencies:
  - separator class 조정 후 orientation별 테스트 expectation을 같은 흐름에서 갱신한다.
