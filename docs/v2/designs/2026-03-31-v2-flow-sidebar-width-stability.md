---
feature: flow-sidebar-width-stability
status: plan_ready
created_at: 2026-03-31T09:25:00+09:00
---

# Flow Sidebar Width Stability

## Goal

- `/flow` 초기 화면에서 시나리오를 선택해 `/flow/$id` 편집 화면으로 진입할 때 좌측 시나리오 패널 폭이 갑자기 줄어들지 않게 만든다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/routes/flow.index.tsx`는 시나리오 트리를 `w-80` 고정 폭 사이드바에 렌더링한다.
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`는 좌측 패널을 `ResizablePanelGroup`의 `18%` 비율 레이아웃으로 시작한다.
  - `frontend/src/routes/flow.$id.tsx`의 `pendingComponent`는 현재 좌측 패널 shell 없이 중앙 로딩 카드만 렌더링한다.
  - 위 세 상태가 서로 다른 폭 기준을 사용하면 시나리오 클릭 직후 레이아웃이 흔들려 보일 수 있다.
- User brief:
  - 초기 화면에서 시나리오 이름을 클릭하면 화면 레이아웃 사이즈가 조정되고, 특히 왼쪽 사이드바가 로딩 중 작게 바뀌는 부분을 확인하고 싶다.

## Plan Handoff

### Scope for Planning

- flow 초기 shell, scenario pending shell, scenario builder가 같은 좌측 패널 기준 폭을 사용하게 정리한다.
- builder 좌측 패널의 초기 폭을 고정 px 기준으로 맞춰 `/flow`에서 보던 폭과 크게 달라지지 않게 만든다.
- `/flow/$id` pending 상태에서도 좌측 패널 footprint가 유지되도록 로딩 shell을 맞춘다.
- 관련 route/component 테스트를 최소 범위로 갱신한다.

### Success Criteria

- `/flow`에서 시나리오를 선택해 `/flow/$id`로 진입할 때 좌측 패널이 눈에 띄게 더 좁아지지 않는다.
- pending 상태가 보이더라도 좌측 패널 footprint가 유지되어 레이아웃 점프가 줄어든다.
- scenario builder의 좌측 패널은 여전히 resizable이며 기존 닫기/열기 동작을 유지한다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- 좌측 패널 수동 리사이즈 값을 영구 저장하는 기능 추가
- flow landing hero 콘텐츠나 전반적인 visual redesign
- 우측 properties 패널 동작 변경

### Open Questions

- 없음. 현재 범위는 좌측 패널의 초기 폭 기준과 pending shell 정렬만 다룬다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/routes/-flow.index.test.tsx src/routes/-flow.$id.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/layouts/flow-workspace-layout.ts`
  - `frontend/src/routes/flow.index.tsx`
  - `frontend/src/routes/flow.$id.tsx`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - related test files
- Shared files to avoid touching in parallel:
  - `frontend/src/layouts/flow-workspace-layout.ts`
- Likely sequential dependencies:
  - shared width constant definition 후 route/builder/test 갱신
