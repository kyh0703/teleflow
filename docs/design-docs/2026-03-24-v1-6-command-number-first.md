# V1.6 Command Number-First Design

**Goal**
`v1.6`은 기존 Command 집합을 번호 기반 서비스 모델에 맞게 다시 정의하고, 입력이 없는 Command의 Properties를 제거해 시나리오 작성 의미를 더 분명하게 만드는 마일스톤이다.

## Context / Inputs
- `docs/AGENTS.md`
- `docs/ARCHITECTURE.md`
- `docs/README.md`
- `docs/project/overview.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `docs/product-specs/active/v1.6-command-number-first.md`
- `README.md`
- `frontend/src/features/scenario/builder/types/scenario.ts`
- `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- `frontend/src/features/scenario/builder/lib/validation.ts`
- `internal/engine/types.go`
- `internal/engine/graph.go`
- `internal/engine/executor.go`

## Problem Statement

현재 코드와 문서는 `MakeCall.targetUri`, `BlindTransfer.targetUser/targetHost`처럼 URI 중심 입력 모델을 전제로 한다.
하지만 실제 서비스 모델은 번호 기반이며, SIP Instance도 URI 라우터가 아니라 Polycom 같은 실제 SIP 단말 역할의 엔드포인트로 이해해야 한다.

이 불일치를 그대로 두면 다음 문제가 계속 남는다.

1. 사용자는 번호를 생각하는데 문서는 URI를 입력하라고 요구한다.
2. 내부 DN 선택과 외부 번호 직접 입력이 한 모델로 설명되지 않는다.
3. `Answer`, `Release`, `Hold`, `Retrieve`처럼 설정값이 없는 노드도 불필요한 Properties 패널을 보여 준다.
4. implementer가 schema 이름, UI, validation, backend 해석 규칙을 다시 결정해야 한다.

## Domain Framing

- SIP Instance는 “전화를 거는 대상 URI를 조립하는 도우미”가 아니라, 실제 SIP 단말 역할의 엔드포인트다.
- 사용자는 시나리오 안에서 “어느 단말이 누구에게 거는가”를 번호 기준으로 생각한다.
- 따라서 Command 입력 계약도 SIP URI가 아니라 번호 문자열이어야 한다.
- 내부 SIP Instance DN 추천과 외부 번호 직접 입력은 서로 다른 저장 모델이 아니라 같은 `number` 입력의 두 경로다.
- 여기서 `number`는 숫자형 타입이 아니라 field name이며, 실제 값 타입은 `string`이다.
- 값은 숫자 중심 식별자지만 `_`를 포함할 수 있다. 예: `4300`, `4300_1`

## Options Considered

### Option A: 기존 URI 필드를 유지하고 UI만 number처럼 보이게 한다
- `targetUri`, `targetUser`, `targetHost`는 그대로 둔다.
- UI에서만 번호 입력처럼 감춘다.

**장점**
- 단기 구현 변경량이 작다.

**단점**
- 문서와 저장 스키마가 계속 어긋난다.
- 사용자는 번호를 입력하는데 implementer는 URI 필드를 유지해야 한다.
- 신규 validation과 후속 refactor 때 다시 혼란이 생긴다.

### Option B: 공식 스키마를 `number`로 교체하고 number-first contract를 세운다
- `MakeCall`과 `BlindTransfer`의 공식 입력 필드를 `number: string`으로 통일한다.
- 추천 DN 선택과 직접 입력 모두 동일한 `number` 문자열로 저장한다.
- 입력이 없는 Command는 Properties를 없애고 그래프 문맥 노드로 정의한다.
- `number` 값은 숫자형으로 coercion하지 않고 string 그대로 유지한다.

**장점**
- 제품 개념, 문서, 저장 스키마를 같은 언어로 맞출 수 있다.
- `MakeCall`과 `BlindTransfer`를 같은 입력 패턴으로 설명할 수 있다.
- 이후 validation 강화도 “설정 노드”가 아니라 “문맥 노드” 기준으로 이어진다.

**단점**
- 기존 필드와 문서를 동시에 정리해야 한다.
- backend/frontend 모두 migration 관점이 필요하다.

### Option C: number와 URI를 병행 공식 지원한다
- `number`와 `targetUri` 계열을 동시에 공식 문서에 남긴다.

**장점**
- 하위 호환 경로를 설명하기 쉽다.

**단점**
- 사용자 모델이 다시 둘로 쪼개진다.
- implementer가 어떤 필드를 진짜 기준으로 써야 하는지 다시 결정하게 된다.

### Recommended Option
- **Option B를 채택한다.**

이유는 `v1.6`의 목적이 “현재 구현 디테일을 덮는 문서”가 아니라, 번호 기반 서비스라는 제품 모델을 Command contract에 반영하는 것이기 때문이다.

## Scope Decisions

`v1.6`에서 고정하는 범위는 아래와 같다.

- `MakeCall`의 공식 입력 필드를 `number: string`으로 정의
- `BlindTransfer`의 공식 입력 필드를 `number: string`으로 정의
- `targetUri`, `targetUser`, `targetHost`를 active contract에서 제거
- 추천 DN + 직접 입력을 함께 지원하는 combobox UX 정의
- `Answer`, `Release`, `Hold`, `Retrieve`의 Properties 제거
- 입력 필요 노드와 입력 불필요 노드의 경계를 문서로 고정

아래 항목은 이번 문서에서 구현 완료 조건으로 올리지 않는다.

- 외부 번호를 어떤 SIP URI로 변환하는지의 구체적 라우팅 규칙
- `Answer after Incoming` 같은 그래프 의미 validation의 전체 구현
- 신규 Command 추가
- `v1.5` builder interaction 재설계

## Common Command Contract

### 입력 모델
- `MakeCall.number`와 `BlindTransfer.number`는 모두 `string` 타입이다.
- 값의 의미는 “번호 기반 대상 식별자 string”이다.
- 같은 시나리오의 SIP Instance DN을 선택할 수도 있고, 외부 번호를 직접 입력할 수도 있다.
- 추천 선택과 직접 입력 모두 최종 저장값은 하나의 `number` 문자열이다.
- `_`를 포함한 값도 유효한 식별자로 취급한다.

### UI 모델
- number 입력은 combobox로 표현한다.
- 옵션 목록은 현재 시나리오의 SIP Instance DN을 추천값으로 보여 준다.
- 사용자는 목록 선택 없이 자유 입력할 수 있다.
- UI는 URI 문법을 가르치지 않는다.
- UI는 `number`를 숫자형으로 제한하지 않으며, `_`를 포함한 string 입력도 허용한다.

### 입력이 없는 Command
- `Answer`, `Release`, `Hold`, `Retrieve`는 개별 Properties가 없다.
- 이 노드들의 의미는 “Assigned SIP Number + 그래프 위치 + 현재 dialog 문맥”으로 결정된다.
- 즉, 이 노드들은 설정 노드가 아니라 실행 문맥 노드다.

### 문서 책임 분리
- active spec은 사용자 관점 요구사항과 범위를 정의한다.
- design doc은 schema 교체, UI 이유, validation follow-up을 설명한다.
- exec plan은 이후 구현 순서를 다룬다.

## Command Groups

### Core Call Flow

| Command | 공식 입력 | Properties | 핵심 의미 |
|---------|-----------|------------|-----------|
| MakeCall | `number` | 있음 | 지정한 번호 대상에게 발신 |
| Answer | 없음 | 없음 | 현재 수신 문맥의 dialog 응답 |
| Release | 없음 | 없음 | 현재 dialog 종료 |
| Hold | 없음 | 없음 | 현재 dialog 보류 |
| Retrieve | 없음 | 없음 | 현재 dialog 보류 해제 |

Core Flow는 `Assigned SIP Number`와 그래프 문맥이 더 중요하다.
특히 `Answer`는 장기적으로 `Incoming` 뒤에서만 유효해야 하며, 이 제약은 후속 validation 항목으로 남긴다.

### Transfer

| Command | 공식 입력 | Properties | 핵심 의미 |
|---------|-----------|------------|-----------|
| BlindTransfer | `number` | 있음 | 현재 dialog를 지정 번호로 전환 |
| MuteTransfer | `primaryCallId`, `consultCallId` | 있음 | 두 dialog 문맥을 사용한 Replaces REFER 전환 |

`BlindTransfer`는 `MakeCall`과 동일한 number-first UX를 사용한다.
`MuteTransfer`는 단일 number 입력으로 축약되지 않는 예외 케이스로 남기고, multi-dialog Command로 문서화한다.

### Media

| Command | 공식 입력 | Properties | 핵심 의미 |
|---------|-----------|------------|-----------|
| PlayAudio | `filePath` | 있음 | 현재 dialog에 오디오 재생 |
| SendDTMF | `digits`, `intervalMs` | 있음 | 현재 dialog에 DTMF 전송 |

Media Command는 입력 필드가 계속 필요하므로 Properties를 유지한다.

## Data / Control Flow

### MakeCall Flow
1. 사용자가 combobox에서 추천 DN을 고르거나 외부 번호를 직접 입력한다.
2. UI는 최종 값을 `number` 하나로 저장한다.
3. backend는 해당 `number`를 서비스 해석 계층에서 실제 target으로 풀어 실행한다.
4. 구현 기준 해석 우선순위는 `managed local DN -> source SIP Instance PBX config` 로 고정한다.
5. local DN이면 기존 loopback local URI를 사용하고, 외부 번호면 source SIP Instance의 `PBXHost` / `PBXPort` / `PBXTransport`로 outbound SIP URI를 만든다.
6. 문서는 여기서 번호 문자열까지만 책임지고, URI 조립 규칙은 별도 책임으로 둔다.
7. `number` 값은 숫자형으로 변환하지 않고 string 그대로 전달한다.

### BlindTransfer Flow
1. 사용자가 동일한 number combobox로 전환 대상을 선택하거나 입력한다.
2. 저장값은 `number` 하나다.
3. backend는 현재 dialog와 `number`를 사용해 MakeCall과 같은 outbound number resolution 규칙으로 REFER 대상을 구성한다.

### Inputless Command Flow
1. 사용자가 `Answer`, `Release`, `Hold`, `Retrieve` 노드를 배치한다.
2. 별도 Properties 패널은 뜨지 않는다.
3. 노드가 어느 SIP Instance 체인에 연결되어 있고 어떤 문맥 뒤에 오는지가 실제 의미를 결정한다.

## Failure Modes

- number 입력이 URI/host 조각과 섞여 문서가 다시 흔들리는 상태
  - 대응: active spec과 design doc에서 공식 입력명을 `number`로 고정한다.
- `number`를 숫자형으로 오해해 `_` 같은 값을 막는 상태
  - 대응: `number`의 실제 타입이 `string`이며 `_` 허용이라는 점을 모든 source-of-truth 문서에 명시한다.
- 내부 DN 추천과 직접 입력이 서로 다른 저장 모델로 나뉘는 상태
  - 대응: 둘 다 동일한 `number` 문자열로 저장한다고 명시한다.
- 무입력 Command에 Properties가 남아 사용자가 설정값을 기대하는 상태
  - 대응: `Answer`, `Release`, `Hold`, `Retrieve`를 문맥 노드로 문서화한다.
- `Answer`가 아무 위치에서나 실행 가능한 것처럼 오해되는 상태
  - 대응: 후속 validation 제약으로 design doc에 명시한다.

## Migration / Legacy

- `targetUri`, `targetUser`, `targetHost`는 `v1.6` active contract에서 제거한다.
- 현재 구현이 이 필드를 사용하고 있다는 사실은 migration 대상으로 기록한다.
- 하위 호환을 위해 레거시 필드가 코드에 남더라도, 새 문서에서는 공식 입력으로 설명하지 않는다.
- 구현 기준 legacy fallback은 아래처럼 제한한다.
  - `MakeCall`: `number`가 없을 때만 `targetUri`를 읽는다.
  - `BlindTransfer`: `number`가 없을 때만 `targetUser` / `targetHost`를 읽는다.
  - 새 저장/편집 경로는 legacy 필드를 다시 쓰지 않는다.

## Verification

- `rg -n "targetUri|targetUser|targetHost|number" README.md docs frontend/src/features/scenario/builder internal/engine`
- `rg -n "MakeCall|BlindTransfer|Answer|Release|Hold|Retrieve|PlayAudio|SendDTMF|MuteTransfer" README.md docs/ARCHITECTURE.md docs/product-specs docs/design-docs`
- 문서 검토 기준:
  - active spec, design doc, README, ARCHITECTURE가 같은 입력 모델을 설명하는가
  - 무입력 Command 집합이 문서마다 동일한가
  - follow-up validation이 구현 완료 조건과 섞이지 않았는가

## Docs to Update
- `docs/README.md`
- `docs/PLANS.md`
- `docs/project/overview.md`
- `docs/project/state.md`
- `docs/project/roadmap.md`
- `docs/ARCHITECTURE.md`
- `README.md`
