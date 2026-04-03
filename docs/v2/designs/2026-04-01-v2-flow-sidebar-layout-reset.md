---
feature: flow-sidebar-layout-reset
status: plan_ready
created_at: 2026-04-01T23:15:00+09:00
---

# Flow Sidebar Layout Reset

## Goal

- `/flow` 메인 진입 화면에서 flow 사이드바 버튼을 다시 눌렀을 때 기대한 대로 진입/토글되지 않는 문제를 고친다.
- `/flow` 메인 화면으로 들어올 때 이전 route에서 남은 레이아웃 패널 상태가 그대로 살아나지 않도록 기본 비활성 상태로 정리한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - flow workspace의 좌측 패널, 콘솔 같은 레이아웃 상태는 `workspace-layout-store`가 소유한다.
  - `/flow`는 builder를 mount하지 않는 landing shell이고 `/flow/:id`가 실제 편집 workspace다.
  - 현재 레이아웃 상태가 session storage에 남아 있거나 route 전환 시 정리되지 않으면 `/flow` 진입 직후 다른 workspace 패널이 활성 상태처럼 보일 수 있다.
  - app sidebar는 `/flow`와 `/flow/:id`를 같은 workspace 계열 route로 취급하며, 재클릭 시 닫기/이동 guard가 걸려 있다.
- User brief:
  - 처음 메인 `/flow` 화면에서 사이드바를 다시 눌러도 안 들어간다.
  - 레이아웃 열림/닫힘을 session storage로 관리하지 않는다면 `/flow` 화면에 들어왔을 때 다른 레이아웃들은 비활성 상태였으면 좋겠다.

## Plan Handoff

### Scope for Planning

- `/flow` landing 진입 시 필요한 workspace panel 기본 상태를 정의하고, 이전 scenario/editor route의 잔여 레이아웃 상태를 초기화하는 위치를 정리한다.
- app sidebar에서 flow nav item을 다시 눌렀을 때 `/flow` root와 `/flow/:id` 사이에서 기대한 토글/진입 동작이 유지되도록 route 판단과 navigation guard를 맞춘다.
- 관련 layout/store/route 테스트를 최소 범위로 보강해 회귀를 막는다.

### Success Criteria

- 사용자가 `/flow/:id` 또는 다른 route에서 `/flow` 메인 화면으로 이동하면 좌측 builder 패널, 우측 properties 패널, 하단 console 같은 다른 레이아웃이 기본 비활성 상태로 시작한다.
- `/flow` 계열 nav를 다시 클릭했을 때 flow 메인 진입이 막히지 않고, 기존 toggle-close 계약도 깨지지 않는다.
- `/flow` landing shell과 `/flow/:id` builder가 공유하는 sidebar 폭/기본 레이아웃 계약은 유지된다.
- 관련 Vitest 테스트와 `frontend` build가 통과한다.

### Non-Goals

- 레이아웃 persistence 정책을 전역적으로 새로 설계하거나 복수 route에 공통 저장 전략을 추가하는 작업
- `/flow` landing 화면의 비주얼 개편
- builder 내부 상호작용이나 scenario 저장 로직 자체 변경

### Open Questions

- 없음. 이번 범위는 `/flow` root 진입 시 레이아웃 초기 상태와 nav 재진입 동작만 다룬다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/layouts/app-sidebar-guard.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/routes/-flow.index.test.tsx src/layouts/flow-layout.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/layouts/app-sidebar.tsx`
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/layouts/flow-layout.tsx`
  - `frontend/src/routes/flow.index.tsx`
  - related test files
- Shared files to avoid touching in parallel:
  - `frontend/src/layouts/store/workspace-panel-store.ts`
  - `frontend/src/layouts/app-sidebar.tsx`
- Likely sequential dependencies:
  - panel reset contract를 store/layout에서 먼저 정한 뒤 nav guard와 route tests를 갱신
