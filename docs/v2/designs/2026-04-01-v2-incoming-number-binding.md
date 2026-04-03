---
feature: incoming-number-binding
status: plan_ready
created_at: 2026-04-01T17:10:00+09:00
---

# Incoming Number Binding

## Goal

- `INCOMING` 이벤트가 SIP Instance DN 변경에 깨지지 않도록 instance ownership을 번호가 아니라 그래프 연결 기준으로 정리하고, `INCOMING` 자체는 번호와 대기시간을 직접 입력하는 실행 필터 노드로 되돌린다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-01-v2-flow-run-instance-inference.md`
  - `docs/v2/designs/2026-03-31-v2-builder-inline-incoming-input.md`
  - `docs/v2/designs/2026-03-31-v2-builder-event-node-properties-removal.md`
- Existing system facts:
  - backend `internal/engine/graph.go`는 `INCOMING.number`를 SIP Instance DN으로 해석해 `InstanceID`를 추론하고, 일치하는 DN이 없으면 `node <id> references unknown number <n>` 에러를 반환한다.
  - frontend `instance-assignment.ts`, `validation.ts`, `use-flow-editor-controller.ts`도 `INCOMING.number -> SIP Instance DN` 결합을 공유한다.
  - 현재 `EventNode`는 `TIMEOUT`만 inline editor를 렌더하고, `INCOMING` 번호 입력 UI는 제거된 상태다.
  - backend `executeIncoming`은 현재 `IncomingNumber`를 실행 필터로 사용하지 않고 첫 incoming dialog를 그대로 소비한다.
- User brief:
  - SIP Instance 번호를 바꾸면 `Failed to start scenario: node ... references unknown number 4605`가 발생한다.
  - `Incoming`은 MakeCall처럼 번호를 직접 입력하는 노드여야 하고, 기다리는 시간도 입력할 수 있어야 한다.
  - 먼저 원인을 파악하고 실제 동작까지 개선해 달라.

## Plan Handoff
### Scope for Planning
- backend parser에서 `INCOMING.number`를 instance ownership 추론 키로 더 이상 사용하지 않도록 수정한다.
- frontend assignment/validation/auto-fill 경로에서 `INCOMING.number -> SIP Instance DN` 결합을 제거한다.
- `INCOMING` 노드 UI에서 number와 timeout을 inline 편집 가능하게 복구한다.
- backend executor에서 `INCOMING.number`를 실제 incoming caller filter로 사용하도록 정리하고 관련 regression test를 추가한다.

### Success Criteria
- SIP Instance DN을 바꿔도 `INCOMING.number`가 예전 DN이라는 이유만으로 parse error가 발생하지 않는다.
- `INCOMING` 노드는 SIP Instance 연결이 있으면 ownership이 결정되고, `number`는 임의 번호 입력 필드로 남는다.
- `INCOMING` 노드 카드에서 번호와 timeout을 직접 수정할 수 있다.
- 실행 시 `INCOMING.number`가 비어 있지 않으면 그 번호와 일치하는 incoming caller만 통과시키고, 아니면 timeout까지 대기한다.
- 관련 frontend/backend 테스트와 build가 통과한다.

### Non-Goals
- SIP call routing 모델 전체 재설계
- MakeCall/BlindTransfer 번호 UX 변경
- PBX vendor별 caller/callee header 호환성 전부 해결

### Open Questions
- `INCOMING.number` 비교 대상을 caller `FromUser()`로 둘지 다른 header 기준으로 넓힐지는 후속 확장 여지가 있다. 이번 slice는 현재 executor가 이미 로그에 쓰는 `FromUser()` 기준으로 닫는다.

### Suggested Validation
- `go test ./internal/engine -run "TestParseScenario|TestExecuteIncoming"`
- `go test ./internal/engine`
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/components/scenario-builder.test.tsx`
- `cd frontend && npm run build`
- `manual: SIP Instance DN을 바꾼 뒤에도 /flow 실행이 되고, INCOMING number/timeout 편집이 가능하며 지정 번호가 아닌 호출은 대기 상태를 유지하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/*test.go`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - related frontend tests
- Shared files to avoid touching in parallel:
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - ownership 규칙을 backend/frontend에서 먼저 일치시킨 뒤, UI와 executor filter 테스트를 그 규칙 위에 맞춰야 한다.
