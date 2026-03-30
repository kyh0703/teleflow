---
feature: builder-inline-command-inputs
status: plan_ready
created_at: 2026-03-30T10:42:00+09:00
---

# Builder Inline Command Inputs

## Goal

- `BlindTransfer`와 `SendDTMF`를 별도 properties panel 없이 노드 카드 안에서 직접 편집할 수 있게 바꾼다.
- command 입력 UX를 `MakeCall`과 같은 인라인 편집 모델로 맞춰 builder 조작 흐름을 단순화한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-builder-makecall-inline-input.md`
  - `docs/v2/completed/builder-makecall-inline-input.md`
- Existing system facts:
  - 현재 `MakeCall`만 `CommandNode` 내부 인라인 입력을 사용하고, `BlindTransfer`와 `SendDTMF`는 properties panel에서 편집한다.
  - `BlindTransfer`는 `MakeCall`과 같은 number-first 계약을 쓰므로 인라인 number 입력으로 옮겨도 데이터 계약을 바꿀 필요가 없다.
  - `SendDTMF`는 `digits`와 `intervalMs` 두 값을 사용하므로 properties panel 제거 시 두 값 모두 노드 본문에서 계속 편집 가능해야 기능 손실이 없다.
  - properties sidebar 노출 여부는 `commandHasPropertiesPanel()`과 `usesInlineCommandEditor()` 헬퍼가 결정한다.
- User brief:
  - `blindTransfer`랑 `SendDTMF`도 따로 프로퍼티 탭 두지 말고 `MakeCall` 노드 참고해서 input box로 두면 될 것 같다.

## Plan Handoff

### Scope for Planning

- `BlindTransfer`와 `SendDTMF`를 인라인 편집 command로 분류해 properties sidebar에서 제외한다.
- `CommandNode`에서 `BlindTransfer` number 입력과 `SendDTMF`의 `digits`/`intervalMs` 입력을 렌더링한다.
- `BlindTransfer`는 기존 number normalization 경로를 재사용해 legacy target 필드를 계속 정리한다.
- `SendDTMF` 인라인 입력은 현재 유효성 규칙과 기본 interval 동작을 유지한다.
- 관련 builder 테스트를 인라인 편집 기준으로 갱신한다.

### Success Criteria

- `BlindTransfer`와 `SendDTMF`를 선택해도 우측 properties panel에 command form이 나타나지 않는다.
- `BlindTransfer` 노드 카드에서 number를 직접 수정할 수 있고 기존 `number` 필드에 반영된다.
- `SendDTMF` 노드 카드에서 `digits`와 `intervalMs`를 직접 수정할 수 있고 기존 필드에 반영된다.
- `BlindTransfer` legacy `targetUser`/`targetHost` 정리 동작과 `SendDTMF` 입력 필터링 규칙이 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- `PlayAudio`, `MuteTransfer`, event 노드 등 다른 properties UI 구조 변경
- backend command contract 또는 scenario schema 변경
- `SendDTMF` 입력을 combobox나 새 커스텀 위젯으로 확장하는 작업

### Open Questions

- 없음. 기능 손실을 피하기 위해 `SendDTMF`의 `intervalMs`도 인라인으로 함께 노출하는 전제로 진행한다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
- `cd frontend && npm run build`
