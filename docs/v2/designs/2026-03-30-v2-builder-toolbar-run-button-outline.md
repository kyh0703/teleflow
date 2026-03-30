---
feature: builder-toolbar-run-button-outline
status: plan_ready
created_at: 2026-03-30T18:02:00+09:00
---

# Builder Toolbar Run Button Outline

## Goal

- 플로우 상단 툴바에서 `Run` 버튼의 검은 채움 스타일을 제거하고, `Save` 버튼과 어울리는 투명/아웃라인 계열 버튼으로 맞춘다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`에서 `Save` 버튼은 반투명 배경과 상태별 아이콘 tone을 사용한다.
  - 같은 컴포넌트의 `Run` 버튼은 현재 검은색 채움(`bg-slate-950`) 또는 짙은 secondary 채움으로 렌더링된다.
  - `Run` 버튼은 현재 시나리오 실행 여부에 따라 `Play`/`Square` 아이콘과 접근성 label만 바뀌고, 동작 자체는 toolbar styling과 분리되어 있다.
- User brief:
  - 저장 버튼 옆 실행 버튼의 검은색 느낌을 빼고 저장 버튼처럼 톤을 맞춰 달라.
  - 가능하면 배경은 투명하게 하고, 테두리는 있어도 된다.
  - 저장 버튼도 같이 색을 빼는 방향은 가능하지만 필수는 아니다.

## Plan Handoff

### Scope for Planning

- `CanvasToolbar` 안에서 `Run` 버튼의 filled variant 의존을 제거하고, `Save` 버튼과 맞는 투명/outline 스타일 클래스로 바꾼다.
- 실행 중/정지 상태 구분은 아이콘과 neutral tone 차이만으로 유지하고, `Save` 버튼의 저장 상태 색상 의미는 보존한다.
- 필요하면 save/run 버튼이 공유할 수 있는 toolbar button base class를 같은 파일 안에서 정리한다.
- 관련 toolbar test를 현재 의도에 맞게 보강한다.

### Success Criteria

- `Run` 버튼이 더 이상 검은색 채움 버튼으로 보이지 않는다.
- `Run` 버튼은 투명 또는 반투명 배경과 border를 가진다.
- `Save` 버튼의 `saved`/`modified`/`saving` 상태 색상 표현은 유지된다.
- `Run`/`Stop` label 전환과 disabled 동작은 그대로 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- 실행 엔진 동작이나 `Run`/`Stop` 로직 변경
- 저장 상태 store 또는 tooltip 문구 구조 변경
- 상단 툴바 레이아웃 재배치

### Open Questions

- 없음. 사용자 요청은 시각 스타일 정리에 한정하고, 기존 저장 상태 색상 의미는 회귀 위험 때문에 유지한다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas-toolbar.test.tsx`
- `cd frontend && npm run build`
