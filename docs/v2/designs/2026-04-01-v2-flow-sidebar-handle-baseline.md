---
feature: flow-sidebar-handle-baseline
status: plan_ready
created_at: 2026-04-01T22:15:00+09:00
---

# Flow Sidebar Handle Baseline

## Goal

- `/flow` 좌측 사이드바와 canvas 사이의 resizable handle이 hover 전에도 얇은 기준선으로 보여 경계가 더 또렷하게 읽히도록 만든다.
- hover 시 나타나는 handle affordance는 유지하되, idle 상태에서도 “여기가 분리 경계”라는 시각 단서를 남긴다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-31-v2-resizable-handle-hover-gap-fix.md`
  - `docs/v2/designs/2026-03-31-v2-resizable-handle-flush-alignment.md`
- Existing system facts:
  - `frontend/src/components/ui/resizable.tsx`의 `ResizableHandle`은 flow sidebar, properties panel, flow console 등 여러 split에서 공용으로 쓰인다.
  - 현재 indicator는 기본 `opacity-0`이라 hover/focus/active 상태가 아니면 완전히 사라진다.
  - 이전 patch는 공백 제거와 hover-only visibility에 초점을 맞췄고, idle 기준선은 의도적으로 제거된 상태다.
- User brief:
  - 왼쪽 사이드바에서 hover할 때만 handle이 생기는데, hover 전에도 얇은 선이 있었으면 좋겠다.

## Plan Handoff

### Scope for Planning

- 공용 `ResizableHandle` indicator에 idle baseline을 추가하되 separator footprint와 hover affordance는 유지한다.
- idle 상태에서는 얇고 은은한 선, hover/focus/drag 상태에서는 더 선명한 기존 handle 인상으로 전환되게 조정한다.
- orientation별 indicator class contract를 테스트로 갱신한다.
- 이번 slice는 sidebar 체감이 목표지만 구현은 공용 handle 범위에서 닫는다.

### Success Criteria

- flow left sidebar 경계에 hover 전에도 얇은 기준선이 보인다.
- hover/focus/drag 시 handle은 idle 상태보다 더 선명하게 보인다.
- 기존 separator footprint와 panel spacing 회귀는 생기지 않는다.
- 관련 Vitest와 frontend build가 통과한다.

### Non-Goals

- resizable drag behavior 변경
- sidebar width 정책 변경
- handle 색상 체계 전면 재설계
- flow console / properties panel 전용 개별 스타일 분기 추가

### Open Questions

- 없음. 공용 `ResizableHandle`의 idle visibility 조정만으로 범위를 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 left sidebar 경계가 hover 전에도 얇게 보이고 hover 시 더 진해지는지 확인

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/components/ui/resizable.tsx`
  - `frontend/src/components/ui/resizable.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/components/ui/resizable.tsx`
- Likely sequential dependencies:
  - idle baseline 스타일 조정 후 orientation별 테스트 expectation을 같은 흐름에서 갱신한다.
