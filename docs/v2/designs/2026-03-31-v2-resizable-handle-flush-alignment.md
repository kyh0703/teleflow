---
feature: resizable-handle-flush-alignment
status: plan_ready
created_at: 2026-03-31T22:05:00+09:00
---

# Resizable Handle Flush Alignment

## Goal

- 공용 resizable handle이 세로/가로 양쪽 방향에서 패널 경계에 딱 붙어 보이도록 표시선을 더 두껍고 덜 떠 보이게 조정한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - `frontend/src/components/ui/resizable.tsx`의 `ResizableHandle`은 `react-resizable-panels` separator를 공용으로 감싼다.
  - 현재 indicator는 orientation별 길이는 맞지만, 1px rounded line이 hover 시에만 강하게 보여 시각적으로 살짝 떠 있는 인상을 준다.
  - 이 컴포넌트는 `flow-console-panel`과 settings/workspace split 등 여러 레이아웃에서 재사용된다.
- User brief:
  - 세로인거랑 가로인거 resizable handle이 약간 떠있는것처럼 보여서 더 두껍게 하고 패널 경계에 딱 붙어보이게 조정

## Plan Handoff

### Scope for Planning

- 공용 `ResizableHandle` indicator를 orientation별 2px 선으로 조정하고 기본 가시성을 높여 경계 밀착감을 만든다.
- hover/focus 시 강조는 유지하되, 기본 상태에서도 separator line이 보이도록 톤을 조정한다.
- orientation별 class contract를 테스트에 고정한다.

### Success Criteria

- horizontal panel group에서 세로 divider line이 기존보다 두껍고 항상 보여 경계에 붙어 보인다.
- vertical panel group에서 가로 divider line도 동일한 시각 톤으로 붙어 보인다.
- 공용 handle 테스트와 `frontend` build가 통과한다.

### Non-Goals

- panel size 정책 변경
- drag behavior나 keyboard resize 동작 변경
- 다른 layout spacing 리디자인

### Open Questions

- 없음. 변경 범위는 공용 separator indicator 스타일과 테스트로 제한한다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/components/ui/resizable.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/components/ui/resizable.tsx`
  - `frontend/src/components/ui/resizable.test.tsx`
  - `docs/v2/designs/2026-03-31-v2-resizable-handle-flush-alignment.md`
  - `docs/v2/plans/resizable-handle-flush-alignment.md`
- Shared files to avoid touching in parallel:
  - `frontend/src/components/ui/resizable.tsx`
- Likely sequential dependencies:
  - indicator thickness/visibility 조정 후 orientation별 테스트 expectation 갱신
