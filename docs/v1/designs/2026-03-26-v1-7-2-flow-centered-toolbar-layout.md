# v1.7.2 Flow Centered Toolbar Layout

## Goal
- scenario workspace 상단의 이중 UI를 정리하고, 하나의 중앙 상단 툴바로 핵심 액션을 모은다.
- 기존 헤더 영역은 제거하고, 우측 상단 floating toolbar 버튼 묶음도 제거한다.
- 중앙 상단에는 drag/link mode 표시 및 전환 아이콘, 저장 버튼, 실행 버튼만 남겨 이미지처럼 단순한 제어 구조를 만든다.

## Context / Inputs
- 현재 scenario workspace는 [`frontend/src/features/scenario/builder/components/scenario-builder.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/scenario-builder.tsx)에 상단 헤더가 있고, [`frontend/src/features/scenario/builder/components/canvas.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/canvas.tsx)에 우측 상단 `CanvasToolbar`와 중앙 `ModeIndicator`가 따로 배치되어 있다.
- [`frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/canvas-toolbar.tsx)는 실행, 저장, undo, redo, delete를 한 묶음으로 제공한다.
- [`frontend/src/features/scenario/builder/components/mode-indicator.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/mode-indicator.tsx)는 drag/link 상태를 별도 pill UI로 보여준다.
- 사용자 요청은 현재 헤더를 없애고, 우측 상단 툴바 버튼도 제거한 뒤, 이미지 예시처럼 중앙 상단에 mode control, 저장, 실행만 보이게 재배치하는 것이다.

## Problem Statement
- 현재 UI는 상단 헤더, 중앙 mode indicator, 우측 상단 floating toolbar가 분리되어 있어 시선이 세 군데로 갈린다.
- 실행/저장 같은 핵심 액션보다 undo/redo/delete 같은 부가 액션이 같은 비중으로 떠 있어 상단 제어 구조가 무겁다.
- 요청된 방향은 workspace 진입 직후 조작 모드와 핵심 액션만 빠르게 인지되는 상단 단일 제어 바다.

## Options Considered
### Option A. 현재 구조 유지
- 상단 헤더, 중앙 mode indicator, 우측 상단 toolbar를 그대로 둔다.
- 장점: 구현 변경이 가장 적다.
- 단점: 이번 요청과 맞지 않고, 상단 정보 구조가 계속 분산된다.

### Option B. 중앙 상단 통합 툴바로 재배치
- 헤더와 우측 상단 toolbar를 제거하고, 중앙 상단에 mode + save + run만 남긴다.
- 장점: 요청 이미지와 가장 가깝고, 핵심 액션에만 시선을 집중시킬 수 있다.
- 단점: 기존 undo/redo/delete 진입점은 별도 처리 방침을 정해야 한다.

### Option C. 헤더는 제거하고 우측 상단 toolbar는 축소 유지
- 헤더를 없애되, 우측 상단 toolbar를 작게 남기고 mode만 중앙에 둔다.
- 장점: 구현 난이도는 중간이다.
- 단점: 사용자 요청인 "오른쪽 상단 버튼들 싹 제거"와 맞지 않는다.

## Recommended Option
- Option B를 채택한다.
- scenario workspace 상단 제어는 중앙 정렬된 단일 툴바로 통합한다.
- 툴바에는 drag/link mode control, 저장, 실행만 남긴다.
- 기존 scenario title/save status 텍스트 헤더는 제거한다.
- undo/redo/delete는 이번 patch 범위에서는 제거하거나 다른 진입점으로 이동 여부를 execute 단계에서 최소 변경 기준으로 정한다. 기본 방향은 상단에서 제외다.

## Scope Decision
### In Scope
- [`frontend/src/features/scenario/builder/components/scenario-builder.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/scenario-builder.tsx)의 기존 상단 헤더 제거
- [`frontend/src/features/scenario/builder/components/canvas.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/canvas.tsx)의 우측 상단 toolbar 제거 및 중앙 상단 툴바 배치
- [`frontend/src/features/scenario/builder/components/canvas-toolbar.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/canvas-toolbar.tsx), [`frontend/src/features/scenario/builder/components/mode-indicator.tsx`](D:/Project/sipflow/frontend/src/features/scenario/builder/components/mode-indicator.tsx)의 통합 또는 역할 재구성
- 저장 버튼과 실행 버튼의 기존 동작을 유지한 채 시각 배치만 변경
- drag/link mode가 중앙 툴바 안에서 즉시 인지되도록 UI 조정

### Out Of Scope
- scenario save/run 비즈니스 로직 변경
- `/flow` 메인 페이지나 `/flow/:id` 라우팅 계약 변경
- `workspace-layout-store`, `scenario-store` 책임 변경
- canvas 내부 노드 편집 UX 전체 개편
- 새 실행 기능, 새 저장 정책, 새 단축키 추가

## Plan Handoff
1. 현재 scenario workspace 상단 제어 요소를 중앙 상단 단일 툴바 기준으로 재배치한다.
   검증: 상단 헤더가 사라지고, 우측 상단 floating toolbar도 더 이상 렌더되지 않는다.
2. drag/link mode control, 저장, 실행 버튼만 중앙 툴바에 남긴다.
   검증: 사용자는 중앙 상단에서 mode 상태 확인과 저장/실행을 수행할 수 있다.
3. 기존 save/run 동작이 깨지지 않도록 연결을 유지한다.
   검증: 저장 버튼과 실행 버튼이 기존 액션 핸들러에 그대로 연결된다.
4. 최소 검증과 문서 상태를 갱신한다.
   검증: 관련 build 또는 targeted test가 통과하고, 이후 `plan`이 바로 구현 task로 분해 가능하다.

## Execute Delta (2026-03-26)
- `ScenarioBuilder`의 기존 상단 텍스트 헤더를 제거했고, left sidebar / canvas / properties panel 레이아웃은 유지했다.
- `Canvas` 안에서 중앙 상단 overlay 위치에 `CanvasToolbar`를 배치해 drag/link mode, 저장, 실행/중지만 노출하도록 재구성했다.
- 기존 중앙 `ModeIndicator` 단독 렌더와 우측 상단 floating toolbar는 제거했다.
- `undo/redo/delete`는 이번 patch 범위에서 상단 툴바에서 제외했고, 별도 대체 진입점은 추가하지 않았다.

## Verification Snapshot
- `frontend/` workdir에서 `npm exec -- vitest run --environment jsdom src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx` pass (`2` files, `6` tests).
- `frontend/` workdir에서 `npm run build` pass.
