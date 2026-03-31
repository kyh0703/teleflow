---
feature: flow-console-resize-handle-width
status: plan_ready
created_at: 2026-03-31T14:31:16+09:00
---

# Flow Console Resize Handle Width

## Goal

- 하단 console footer의 resize handle 표시선이 전체 너비를 쓰지 못하고 짧은 세로선처럼 보이는 문제를 수정한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - `frontend/src/layouts/flow-console-panel.tsx`는 `orientation="vertical"`인 `ResizablePanelGroup` 안에서 하단 console panel을 렌더한다.
  - `frontend/src/components/ui/resizable.tsx`의 `ResizableHandle`은 separator 자체와 내부 indicator를 Tailwind `aria-*` 변형으로 스타일링한다.
  - separator의 `aria-orientation`는 handle 루트에는 적용되지만, 내부 indicator는 같은 속성을 직접 가지지 않아서 orientation별 표시선 스타일이 제대로 전환되지 않는다.
- User brief:
  - 하단 푸터의 resizable handle이 `w-full`처럼 전체 폭으로 보이지 않고 이미지처럼 작게 렌더링된다.

## Plan Handoff

### Scope for Planning

- 공용 `ResizableHandle` indicator가 부모 separator의 orientation 상태를 기준으로 스타일을 바꾸도록 수정한다.
- orientation별 기대 스타일을 테스트에서 직접 검증해 같은 회귀를 막는다.

### Success Criteria

- vertical panel group에서 handle indicator가 가로 1px 선이 아니라 전체 폭을 쓰는 가는 수평선으로 렌더된다.
- horizontal panel group의 기존 세로 indicator 동작은 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- console panel 높이 정책 변경
- 다른 레이아웃의 리사이즈 UX 리디자인
- handle 색상이나 hover 모션 변경

### Open Questions

- 없음. 원인은 공용 handle indicator의 orientation variant 적용 범위로 좁혀진 상태다.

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
  - indicator class 수정 후 테스트 expectation 갱신
