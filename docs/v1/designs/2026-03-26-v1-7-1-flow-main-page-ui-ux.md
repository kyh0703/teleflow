# v1.7.1 Flow Main Page UI UX

## Goal
- `/flow` 메인 페이지의 첫 인상을 더 명확하고 의도적인 UI/UX로 정리한다.
- `v1.7`에서 확정한 route/store 계약은 유지하고, 비선택 workspace shell의 시각 표현과 사용성만 patch 수준으로 조정한다.
- 사용자가 `/flow`에 진입했을 때 "시나리오를 아직 선택하지 않은 상태"와 "무엇을 하면 되는지"를 더 빠르게 이해하게 만든다.

## Context / Inputs
- `v1.7`에서 `/flow`는 builder/canvas를 mount하지 않는 workspace shell로 분리됐다.
- 현재 구현된 [`frontend/src/routes/flow.index.tsx`](D:/Project/sipflow/frontend/src/routes/flow.index.tsx)는 사용자가 별도로 조정한 hero형 메인 화면을 사용한다.
- 좌측 패널은 `workspace-layout-store`가 소유하며, scenario tree 또는 palette를 함께 보여 줄 수 있다.
- 이번 범위는 route semantics 변경이 아니라 `/flow` 메인 페이지의 visual hierarchy, copy, empty-state UX 조정이다.

## Problem Statement
- 현재 `/flow` 메인 페이지는 시각적으로 강한 인상을 주지만, "여기가 빈 workspace이며 다음 행동이 무엇인지"를 항상 가장 빠르게 전달하는 구조는 아니다.
- patch 수준의 변경이라도 `/flow` 화면이 marketing-like hero와 workspace entrypoint 사이에서 어떤 역할을 우선하는지 짧게 고정해 둘 필요가 있다.
- `v1.7`에서 이미 닫은 route/store 계약과 섞이지 않도록, 이번 변경의 범위를 UI/UX patch로 명시해야 한다.

## Options Considered
### Option A. 현재 `/flow` 메인 페이지 유지
- 구현을 그대로 둔다.
- 장점: 추가 작업이 없다.
- 단점: 이번 patch 범위와 의도가 문서화되지 않고, 이후 `/flow` 메인 페이지 조정이 route 구조 변경과 다시 섞일 수 있다.

### Option B. `/flow` 메인 페이지를 patch milestone로 별도 정의
- 현재 `/flow` 메인 페이지 UI/UX를 별도 patch 설계로 문서화한다.
- 장점: `v1.7`의 구조 결정과 `v1.7.1`의 visual/UX 조정을 분리할 수 있다.
- 단점: 작은 변경에도 설계/plan 문서가 하나 더 생긴다.

## Recommended Option
- Option B를 채택한다.
- `v1.7.1`은 `/flow` main page UI/UX patch로 정의한다.
- `/flow/:id`, settings route, workspace store ownership은 건드리지 않는다.
- `/flow` 화면은 "빈 workspace shell"이라는 의미를 유지하되, hero/empty-state/call-to-action의 우선순위를 더 명확히 하는 방향으로 조정한다.

## Scope Decision
### In Scope
- [`frontend/src/routes/flow.index.tsx`](D:/Project/sipflow/frontend/src/routes/flow.index.tsx) 내부의 visual layout, copy, emphasis, empty-state UX 조정
- 필요 시 `/flow` 메인 페이지와 직접 연결된 small presentational helper 정리
- desktop/mobile에서 `/flow` 메인 페이지 첫 화면 이해도 개선
- `v1.7` route/store 계약을 유지한다는 설계 delta 명시

### Out Of Scope
- `/flow/:id` 편집 화면 구조 변경
- `workspace-layout-store`, `scenario-store`, sidebar navigation 계약 변경
- 새 metadata API 추가
- settings route 또는 deep-link 하위 호환 변경
- backend, execution, scenario builder 동작 변경

## Plan Handoff
1. 현재 `/flow` 메인 페이지의 핵심 메시지와 행동 유도를 다시 정리한다.
   검증: 사용자가 `/flow`에서 "빈 workspace 상태"와 "다음 행동"을 UI만 보고 이해할 수 있다.
2. `flow.index.tsx`의 visual hierarchy를 조정하되, 사용자가 만든 현재 디자인 방향은 최대한 유지한다.
   검증: 기존 custom hero 톤은 유지하면서 copy/spacing/panel balance가 더 명확해진다.
3. route/store 계약이 바뀌지 않았음을 확인한다.
   검증: `/flow`는 여전히 builder/canvas를 mount하지 않고, `/flow/:id` 진입 계약도 그대로다.
4. patch 범위에 맞는 최소 검증과 문서 정리를 수행한다.
   검증: 관련 UI 테스트 또는 build 수준 검증이 통과하고, 이후 `plan`이 바로 구현 task로 분해할 수 있다.
