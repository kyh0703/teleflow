---
feature: incoming-caller-filter-option-copy
status: plan_ready
created_at: 2026-04-17T10:25:14+09:00
---

# Incoming Caller Filter Option Copy

## Goal
- `Incoming` 노드의 `Caller Filter` dropdown option copy를 `Any caller` / `Specific caller number`에서 `Any` / `Specific`으로 단순화해, 이미 바로 아래에 보이는 `Caller Number` 입력 라벨과 의미가 중복되지 않게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-10-v3-incoming-caller-filter-mode.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`는 `Incoming` inline editor에서 `Caller Filter` select를 렌더링하고, 현재 option text를 `Any caller`와 `Specific caller number`로 보여준다.
  - caller filter의 실제 계약과 입력 필드 노출 조건은 이미 `matchMode`와 `Caller Number` field로 충분히 드러난다.
  - runtime/persistence/validation semantics는 이번 요청과 무관하며, 기존 `any_caller` / `caller_number` 값 계약은 그대로 유지해야 한다.
- User brief:
  - Caller filter를 `Any`, `Specific` 두 개로 단순화하고 싶다.
  - `CallNumber` 같은 긴 접미사는 굳이 붙이지 않아도 된다.

## Plan Handoff
### Scope for Planning
- `Incoming` 노드의 caller filter select option user-facing copy만 `Any` / `Specific`으로 바꾼다.
- 접근성 label, persisted value, validation/runtime contract는 유지한다.
- 드롭다운 option text를 직접 검증하는 프론트 테스트를 추가하거나 갱신해 회귀를 막는다.

### Success Criteria
- `Incoming` 노드의 `Caller Filter` dropdown에는 `Any`와 `Specific` 두 옵션만 보인다.
- `Caller Number` 입력 필드는 여전히 `Specific` 선택 시에만 노출된다.
- `matchMode` 내부 값은 계속 `any_caller` / `caller_number`를 사용해 기존 저장 데이터와 호환된다.

### Non-Goals
- caller filter 동작, validation, summary, backend matching semantics를 바꾸지 않는다.
- `Caller Filter` 섹션 라벨이나 `Caller Number` 필드 라벨을 다시 설계하지 않는다.
- 다른 event node copy나 i18n 체계를 함께 정리하지 않는다.

### Open Questions
- 없음. 이번 slice는 select option text 2개만 줄이는 것으로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow 에서 Incoming 노드 Caller Filter dropdown이 Any / Specific으로 보이고 Specific 선택 시에만 Caller Number input이 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
- Likely sequential dependencies:
  - component copy 변경 후 테스트 기대값을 같은 계약으로 맞춘다.
