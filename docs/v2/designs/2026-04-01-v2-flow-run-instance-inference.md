---
feature: flow-run-instance-inference
status: plan_ready
created_at: 2026-04-01T23:58:00+09:00
---

# Flow Run Instance Inference

## Goal

- `/flow`에서 실행 버튼을 눌렀을 때 command/event node에 저장된 `sipInstanceId`가 없어도 실행 그래프가 안정적으로 instance ownership을 추론해 `node ... is missing sipInstanceId` 오류가 나지 않게 한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - frontend `instance-assignment.ts`는 command/event node payload에서 `sipInstanceId`를 제거하는 방향으로 저장 데이터를 정규화한다.
  - frontend validation은 edge/DN 기반으로 instance assignment를 계산해 builder 안에서는 유효한 그래프로 보일 수 있다.
  - backend `internal/engine/graph.go`는 `sipInstanceId`를 우선 읽고, `INCOMING`의 `number`, `sipInstance -> start node`, chain propagation으로만 ownership을 복구한다.
  - 현재 일부 유효한 builder 그래프가 backend parsing 단계에서 `node <id> is missing sipInstanceId`로 실패한다.
- User brief:
  - 최근 수정 후 실행 버튼을 누르면 `Failed to start scenario: node ... is missing sipInstanceId` 오류가 발생한다.

## Plan Handoff
### Scope for Planning
- backend scenario parsing에서 저장 payload에 `sipInstanceId`가 없어도 builder의 assignment 규칙과 일치하는 최소 추론 경로를 추가한다.
- 추론이 모호한 경우에는 기존처럼 명확한 에러를 유지하고, 다른 command/event parsing 계약은 바꾸지 않는다.
- backend 단위 테스트와 필요한 최소 frontend 테스트/fixture를 갱신해 회귀를 막는다.

### Success Criteria
- `sipInstanceId`가 저장되지 않은 command/event chain도 유효한 SIP Instance 연결이 있으면 실행 시 parse error 없이 instance ownership이 결정된다.
- 다중 instance merge처럼 모호한 그래프는 계속 실패하며, 오류 메시지 계약은 유지된다.
- 관련 backend tests와 frontend build/test가 통과한다.

### Non-Goals
- scenario JSON 저장 포맷을 다시 `sipInstanceId` 보존 방식으로 되돌리는 작업
- execution runtime이나 toolbar UX 개편
- 기존 validation 체계 전면 재설계

### Open Questions
- 없음. 우선순위는 backend parse가 frontend assignment 규칙을 따라가도록 맞추는 것이다.

### Suggested Validation
- `go test ./internal/engine/...`
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/instance-assignment.test.ts`
- `cd frontend && npm run build`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/graph.go`
  - `internal/engine/graph_test.go`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
- Shared files to avoid touching in parallel:
  - `internal/engine/graph.go`
  - `internal/engine/graph_test.go`
- Likely sequential dependencies:
  - backend inference contract를 먼저 고정한 뒤 테스트 fixture를 맞춘다.
