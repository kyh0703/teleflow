---
feature: builder-command-property-split
status: plan_ready
created_at: 2026-04-06T12:05:00+09:00
---

# Builder Command Property Split

## Goal

- `command-properties`에 몰린 command별 편집 UI를 실제 사용 프로퍼티 단위의 node property 컴포넌트로 분리한다.
- `Switch` test mock의 `aria-checked` 타입 오류를 제거해 frontend TypeScript 검증이 다시 통과하도록 만든다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 `CommandProperties`는 SIP assignment 표시, `PlayAudio`, `MuteTransfer` 전용 입력을 한 파일에서 모두 처리한다.
  - properties panel은 command node에 대해 `CommandProperties` 하나만 렌더링한다.
  - `command-properties.test.tsx`의 `Switch` mock은 `aria-checked`에 일반 `string`을 넣어 JSX 타입 오류를 만든다.
- User brief:
  - 타입 에러를 먼저 해결하고 싶다.
  - command properties가 단일 컴포넌트라면 실제 사용하는 프로퍼티별 node property 컴포넌트로 분리하는 편이 맞다.

## Plan Handoff

### Scope for Planning

- `CommandProperties` 내부 공통 섹션과 command별 섹션을 분리해, command 데이터 shape에 맞는 작은 property 컴포넌트들로 재구성한다.
- `PropertiesPanel`에서의 사용 방식은 유지하되, command별 렌더링 책임은 properties 디렉터리 내부의 세부 컴포넌트로 이동한다.
- 테스트 mock의 `aria-checked`를 React가 기대하는 타입으로 수정하고, 분리된 구조 기준으로 기존 테스트를 유지 또는 최소 수정한다.

### Success Criteria

- `command-properties.test.tsx`의 `Switch` mock 타입 오류가 사라진다.
- `PlayAudio`, `MuteTransfer`, SIP assignment 표시가 기존 동작을 유지한다.
- command별 property UI가 단일 대형 조건문 대신 분리된 컴포넌트 경계로 표현된다.
- 관련 builder Vitest와 frontend build가 통과한다.

### Non-Goals

- command contract 자체 변경
- properties panel 라우팅 구조 전면 개편
- event node properties 또는 sip instance properties 리팩터링

### Open Questions

- 없음. 이번 범위는 command property UI 구조 정리와 타입 오류 수정으로 한정한다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/command-properties.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/*.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Likely sequential dependencies:
  - 구조 분리 후 테스트 expectation을 맞추는 순서가 안전하다.
