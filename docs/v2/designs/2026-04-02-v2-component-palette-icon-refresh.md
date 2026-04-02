---
feature: component-palette-icon-refresh
status: plan_ready
created_at: 2026-04-02T22:05:00+09:00
---

# Component Palette Icon Refresh

## Goal

- `/flow` 왼쪽 앱 사이드바의 `Components` 버튼 아이콘을 퍼즐이 아니라 더 직접적으로 “컴포넌트/팔레트”를 연상시키는 아이콘으로 바꾼다.
- 동일 의미의 예전 `Node Palette` activity bar 아이콘도 함께 맞춰 UI 의미를 일관되게 유지한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - 현재 앱 사이드바의 `Components` 버튼은 `frontend/src/layouts/app-sidebar.tsx`에서 `Puzzle` 아이콘을 사용한다.
  - builder의 레거시 `activity-bar`도 같은 `Puzzle` 아이콘을 사용한다.
  - 로컬 `lucide-react` 패키지에는 `Component`, `Blocks`, `LayoutGrid` 같은 대체 아이콘이 이미 포함돼 있다.
- User brief:
  - 현재 컴포넌트 아이콘이 마음에 들지 않는다.
  - 컴포넌트를 나타낼 만한 아이콘으로 바꿔 달라.
  - 첨부 이미지의 현재 버튼 위치와 컨텍스트를 기준으로 본다.

## Plan Handoff

### Scope for Planning

- `Components` / `Node Palette` 진입 버튼에서 `Puzzle`을 제거하고 `Component` 계열 아이콘으로 교체한다.
- 앱 사이드바와 레거시 activity bar가 같은 의미의 아이콘을 계속 공유하게 맞춘다.
- 기존 버튼 레이블, 활성 상태, 클릭 동작은 유지한다.

### Success Criteria

- `/flow` 앱 사이드바의 `Components` 버튼이 더 직접적인 컴포넌트 의미의 아이콘으로 표시된다.
- 같은 팔레트 의미를 갖는 `activity-bar` 아이콘도 동일하게 바뀐다.
- 관련 frontend 테스트와 build가 통과한다.

### Non-Goals

- 버튼 레이아웃, 크기, hover/active 스타일 변경
- `Components` 라벨 텍스트 변경
- node palette 내부 UI 재설계

### Open Questions

- 없음. 이번 범위에서는 로컬 Lucide의 `Component` 아이콘을 사용한다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/layouts/app-sidebar.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/features/scenario/builder/components/activity-bar.tsx`
  - related tests if needed
- Shared files to avoid touching in parallel:
  - `frontend/src/layouts/app-sidebar.tsx`
- Likely sequential dependencies:
  - 앱 사이드바 아이콘을 먼저 바꾸고, 이후 레거시 activity bar를 같은 아이콘으로 맞추는 순서면 충분하다.
