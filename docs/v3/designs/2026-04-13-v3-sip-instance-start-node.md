---
feature: sip-instance-start-node
status: plan_ready
created_at: 2026-04-13T13:39:46+09:00
---

# SIP Instance Start Node

## Goal

- builder에서 그래프 시작점을 더 이상 `SIP Instance`로 노출하지 않고 `Start Node`로 바꿔, 시작 역할과 SIP 연결 설정 역할을 분리해 보이게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-06-v2-sip-instance-run-scope.md`
  - `docs/v3/designs/2026-04-09-v3-sip-instance-register-runtime-sync.md`
- Existing system facts:
  - frontend builder는 palette, node shell, properties panel, validation copy 전반에서 시작 노드를 `SIP Instance`로 표기한다.
  - `frontend/src/features/scenario/builder/types/scenario.ts`와 저장 payload는 시작 노드 타입을 여전히 `sipInstance`로 유지하고 있다.
  - backend `internal/engine/graph.go`는 `sipInstance` 노드를 `SipInstanceConfig`로 파싱한 뒤 instance별 `StartNodes`를 만들어 실행한다.
  - command/event ownership 추론과 validation은 “SIP Instance에서 시작된 chain”을 기준으로 계산된다.
  - 현재 노드가 시작점 역할과 SIP account/PBX 설정 holder 역할을 동시에 가져서, canvas 개념상으로는 시작 노드인데 UI 용어는 설정 오브젝트처럼 읽힌다.
- User brief:
  - `우리 지금 SIP Instance를 Start Node로 변경하고 싶어`

## Plan Handoff
### Scope for Planning
- builder에서 보이는 node title, palette section/item, validation copy, properties copy를 `Start Node` 중심 표현으로 바꾼다.
- 시작 노드 properties가 “선택한 SIP instance 설정을 참조하는 시작점”이라는 구조를 더 직접적으로 드러내도록 UI copy와 라벨을 정리한다.
- 가능한 경우 persisted/runtime 계약은 기존 `sipInstance` 타입과 instance ownership model을 유지해 migration 범위를 최소화한다.
- scenario load/save, execution parsing, validation, builder selection/run 흐름이 rename 이후에도 기존 동작을 유지하도록 regression surface를 정리한다.
- frontend와 backend에서 사용자 가시 용어와 내부 식별자 사이 경계를 문서화하거나 테스트로 고정한다.

### Success Criteria
- `/flow` builder에서 시작 노드가 `SIP Instance`가 아니라 `Start Node`로 일관되게 보인다.
- 사용자는 Start Node가 chain의 시작점이며, 필요한 SIP/PBX 설정은 별도 선택값이라는 점을 properties UI에서 이해할 수 있다.
- 기존 scenario JSON과 runtime execution은 rename 이후에도 깨지지 않고 계속 로드/실행된다.
- validation, execution status, run scope처럼 시작 노드에 의존하는 UX가 rename 때문에 혼동되거나 회귀하지 않는다.
- 관련 frontend/backend 테스트가 용어 변경과 compatibility contract를 고정한다.

### Non-Goals
- engine 내부 자료구조명을 전면 `StartNode`로 리네임하는 대규모 리팩터링
- scenario persisted node type을 `sipInstance`에서 다른 schema로 마이그레이션하는 작업
- SIP registration / PBX routing semantics 자체를 변경하는 작업
- command/event graph execution model을 재설계하는 작업

### Open Questions
- 없음. 이번 요청은 사용자 가시 시작점 개념을 `Start Node`로 전환하되 기존 runtime contract를 최대한 유지하는 범위로 닫을 수 있다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/canvas.test.tsx`
- `go test ./internal/engine -count=1`
- `cd frontend && npm run build`
- `manual: /flow 에서 palette, node header, properties, validation 문구가 Start Node 기준으로 일관되게 보이는지 확인`
- `manual: 기존 scenario를 다시 열어 실행했을 때 Start Node rename만 반영되고 실행 동작은 그대로 유지되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - builder-visible copy and node presentation: `frontend/src/features/scenario/builder/components/node-palette.tsx`, `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`, related tests
  - properties/validation wording and helper text: `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`, `frontend/src/features/scenario/builder/lib/validation.ts`, related tests/i18n copy
  - compatibility guardrails: `frontend/src/features/scenario/builder/types/scenario.ts`, `internal/engine/graph.go`, related tests/docs
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
- Likely sequential dependencies:
  - 먼저 rename 범위에서 유지할 internal contract(`sipInstance` persisted/runtime)를 고정한 뒤, 그 위에 builder copy/properties/validation 변경을 맞추는 순서가 안전하다.
