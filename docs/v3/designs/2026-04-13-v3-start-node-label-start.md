---
feature: start-node-label-start
status: plan_ready
created_at: 2026-04-13T15:10:00+09:00
---

# Start Label `Start`

## Goal

- builder 시작점의 사용자 가시 명칭을 `Start Node` 대신 `Start`로 줄여, palette/node title/properties/validation에서 같은 용어로 보이게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
- Existing system facts:
  - 시작 노드 persisted/runtime 타입은 여전히 `sipInstance`이며, 내부 엔진의 `StartNodes` 자료구조와는 별개로 사용자 가시 copy만 `Start Node`로 노출 중이다.
  - `frontend/src/features/scenario/builder/types/scenario.ts`의 `START_NODE_TITLE`가 builder title/palette/default label 판정의 중심 상수다.
  - properties i18n 문구와 validation/toast 문구 일부가 `Start Node`를 직접 문자열로 사용하고 있다.
  - 이번 요청은 내부 식별자 rename이 아니라 사용자에게 보이는 명칭 축약이다.
- User brief:
  - `우리 StartNode로 표기되있는데 Start로 표기하게 바꿔줘`

## Plan Handoff
### Scope for Planning
- builder 시작 노드의 공용 title 상수를 `Start`로 바꾸고, 이를 참조하는 node shell/palette/default label 처리까지 일관되게 맞춘다.
- properties 패널과 i18n copy에서 시작 노드 명칭을 `Start` 기준으로 정리한다.
- validation/toast/test 기대값 등 사용자 가시 문자열이 남아 있는 경로를 함께 정리해 용어 혼선을 없앤다.
- persisted/runtime 타입 `sipInstance`와 backend `StartNodes` 내부 식별자는 유지해 schema/runtime 영향을 피한다.

### Success Criteria
- canvas node header와 palette에서 시작 노드가 `Start`로 보인다.
- properties 패널 기본 섹션 title 및 관련 안내 문구가 `Start` 기준으로 보인다.
- validation/toast/test에서 사용자 가시 명칭이 `Start Node`와 섞이지 않는다.
- 기존 scenario 저장 포맷과 실행 동작은 rename 이후에도 그대로 유지된다.

### Non-Goals
- backend 구조체나 필드명 `StartNodes`를 리네임하는 작업
- persisted node type `sipInstance` 변경 또는 migration
- 시작 노드의 실행 semantics, SIP 설정 모델, validation 규칙 자체 변경

### Open Questions
- 없음. 이번 범위는 UI copy rename으로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow 에서 palette, 시작 노드 title, properties, validation toast가 모두 Start로 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - 공용 start title/canvas/palette: `frontend/src/features/scenario/builder/types/scenario.ts`, `frontend/src/features/scenario/builder/components/node-palette.tsx`, node 관련 테스트
  - properties/i18n copy: `frontend/src/lib/i18n/messages.ts`, `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
  - validation/toast wording: `frontend/src/features/scenario/builder/lib/validation.ts`, `frontend/src/features/scenario/builder/hooks/use-validation.ts`, 관련 테스트
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - 공용 title 상수를 먼저 줄인 뒤, 그 상수를 참조하지 않는 직문자열 copy와 테스트 기대값을 맞추는 순서가 안전하다.
