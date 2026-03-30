---
feature: builder-node-category-colors
status: plan_ready
created_at: 2026-03-30T10:26:23+09:00
---

# Builder Node Category Colors

## Goal

- scenario builder에서 렌더링되는 `SIP Instance`, `Command`, `Event` 노드가 왼쪽 `Node Palette`와 같은 카테고리 색상 체계를 사용하도록 만든다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`가 `SIP Instance`, `Commands`, `Events` 섹션별 색상을 직접 정의한다.
  - 실제 canvas 노드는 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`를 공통 shell로 사용하지만 현재 카테고리별 시각 구분이 거의 없다.
  - `sip-instance-node.tsx`, `command-node.tsx`, `event-node.tsx`가 모두 `NodeShell`을 경유하므로 공통 tone prop으로 범위를 닫을 수 있다.
- User brief:
  - 왼쪽 컴포넌트 레이아웃 탭에서 구분된 `SIP Instance`, `Commands`, `Events` 색상을 노드 렌더링에도 맞추고 싶다.

## Plan Handoff

### Scope for Planning

- palette와 node shell이 같이 사용할 카테고리 색상 토큰을 한 곳으로 모은다.
- `NodeShell`에 category tone을 주입해 노드 카드/아이콘 accent가 palette와 같은 색상 계열을 쓰게 만든다.
- `sip-instance`, `command`, `event` 노드만 tone을 연결하고, 선택/실행 상태 강조는 기존 동작을 유지한다.
- 관련 builder node 테스트만 최소 범위로 갱신한다.

### Success Criteria

- `SIP Instance` 노드는 palette의 sky 계열과 맞는 accent를 사용한다.
- `Command` 노드는 palette의 violet 계열과 맞는 accent를 사용한다.
- `Event` 노드는 palette의 amber 계열과 맞는 accent를 사용한다.
- 선택 상태, 실행 상태, validation 상태 같은 기존 강조 동작이 깨지지 않는다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- branch edge 색상 규칙 변경
- 노드 레이아웃/핸들 위치 변경
- palette의 정보 구조나 드래그 동작 변경

### Open Questions

- 없음. 현재 범위는 공통 색상 토큰 정리와 node shell accent 적용의 단일 slice로 닫힌다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- `cd frontend && npm run build`
