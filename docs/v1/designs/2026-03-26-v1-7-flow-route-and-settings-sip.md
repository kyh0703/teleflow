# v1.7 Flow Route And Settings SIP

## Goal
- Flow workspace를 시나리오 선택 상태와 분리한다.
- 라우팅 구조를 `/flow`, `/flow/:id`, `/settings/general`, `/settings/sip` 중심으로 정리한다.
- 좌측 네비게이션 상태와 마지막 열린 시나리오 복원 상태를 `workspace-layout-store`로 옮긴다.

## Context / Inputs
- 현재 `/flow` 진입 시 시나리오를 선택하지 않아도 builder와 canvas가 렌더링된다.
- 기존 flow sidebar는 route(`/flow/scenario`, `/flow/palette`)에 의존해 패널 상태를 표현한다.
- `scenario-store`는 편집 세션 상태 외에 현재 시나리오 id/name까지 같이 소유하고 있다.
- settings 정보 구조는 `general`, `pbx`, `media`로 남아 있는데, 사용자 용어는 `sip` 기준으로 맞추는 편이 더 일관적이다.

## Problem Statement
- 시나리오 미선택 상태에서도 편집 화면이 먼저 열리면 정보 구조가 흐려지고, 빈 캔버스가 정상 상태처럼 보인다.
- flow sidebar 상태를 route로 분리하면 실제 편집 대상과 패널 표시 상태가 결합되어 URL 구조가 불필요하게 커진다.
- 현재 시나리오 선택 책임이 route와 store에 동시에 걸쳐 있어 저장, 실행, 복원 경계를 흐리게 만든다.
- settings의 `pbx` 경로는 현재 용어와 맞지 않아 탐색 일관성을 해친다.

## Options Considered
### Option A. 기존 route 유지
- `/flow/scenario`, `/flow/palette`를 유지하고 `/flow` 동작만 보정한다.
- 장점: 변경 범위가 작다.
- 단점: 패널 상태가 계속 route 의미를 차지하고, `/flow/:id` 기준의 단순한 정보 구조를 만들 수 없다.

### Option B. flow route 단순화 + layout store 승격
- `/flow`는 empty shell, `/flow/:id`는 실제 편집 화면으로 나눈다.
- 좌측 패널 상태와 마지막 열린 시나리오 복원을 `workspace-layout-store`가 소유한다.
- `scenario-store`는 dirty/save 같은 편집 세션 상태만 유지한다.
- settings route를 `/settings/sip`로 교체한다.

## Recommended Option
- Option B를 채택한다.
- `scenarioId`는 path param으로 고정하고, 표시용 `scenarioName`은 query로 유지한다.
- sidebar의 Tree/Palette 전환은 route 이동이 아니라 layout state 토글로 처리한다.
- `/flow`에서는 시나리오 목록과 empty state만 보여주고 builder/canvas는 렌더링하지 않는다.

## Implementation Note
- `/flow`의 empty shell은 기능 계약만 고정하고, 시각적 구성은 구현 단계에서 조정 가능하다.
- 현재 구현은 사용자가 별도로 조정한 `/flow` 화면을 유지한 상태에서 route/store 계약만 맞춘다.

## Scope Decision
### In Scope
- `/flow`, `/flow/:id`, `/settings/general`, `/settings/sip`, `/settings/media` 라우트 정리
- `/flow/scenario`, `/flow/palette`, `/settings/pbx` 제거
- `workspace-layout-store`에 `leftPanel`, `lastOpenedScenarioId`, `lastOpenedScenarioName` 추가
- `scenario-store`에서 현재 시나리오 id/name 책임 제거
- scenario selection, rename, delete, sidebar navigation 동작을 새 route/store 계약에 맞게 조정

### Out Of Scope
- 시나리오 자동 생성 정책
- query 없이 이름 표시를 복원하는 별도 metadata API 설계
- settings 내부 도메인 모델 전체 rename

## Plan Handoff
1. Flow route를 `/flow` empty shell + `/flow/:id` editor 구조로 재편한다.
   검증: `/flow`에서는 canvas가 렌더링되지 않고, `/flow/:id`에서는 기존 편집 기능이 동작한다.
2. 좌측 패널 상태와 마지막 열린 시나리오를 `workspace-layout-store`로 이동한다.
   검증: sidebar 토글과 새로고침 후 마지막 시나리오 복원 정보가 유지된다.
3. `scenario-store`를 편집 세션 상태만 가지도록 축소하고 현재 시나리오 식별은 route로 읽는다.
   검증: 저장/실행/dirty guard가 route param 기반으로 정상 동작한다.
4. settings route를 `/settings/sip`로 교체하고 관련 UI/테스트를 정리한다.
   검증: `/settings/general`, `/settings/sip`, `/settings/media` 진입이 모두 정상 동작한다.
