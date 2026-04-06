---
feature: sip-instance-run-scope
status: plan_ready
created_at: 2026-04-06T09:41:12+09:00
---

# SIP Instance Run Scope

## Goal

- builder `Run` 버튼이 scenario 전체 graph를 실행하지 않고, 현재 선택에서 해석된 단일 `SIP Instance` chain만 실행하도록 바꿔 `node ... is missing sipInstanceId` 오류를 피하고 실행 단위를 사용자 의도와 맞춘다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 현재 builder canvas는 `startScenario(currentScenarioId)`를 호출해 저장된 scenario 전체를 backend로 실행한다.
  - backend `ParseScenario`는 graph 전체를 검증하므로, 다른 instance에 속하지 않거나 아직 미완성인 node가 있으면 선택한 chain과 무관해도 `missing sipInstanceId`로 실행이 실패한다.
  - frontend에는 `selectedNodeId`와 `resolveInstanceAssignments()`가 있어 현재 선택이 어느 SIP Instance chain에 속하는지 계산할 수 있다.
  - engine은 scenario를 로드한 뒤 `ParseScenario()`로 전체 flow JSON을 `ExecutionGraph`로 바꾸고, instance별 start node를 병렬 실행한다.
- User brief:
  - `Failed to start scenario: node ... is missing sipInstanceId`
  - `실행버튼 누르면 전체 노드가 실행될게 아니고 SIPInstance기준으로만 실행시키면돼`

## Plan Handoff
### Scope for Planning
- builder canvas run toggle이 현재 선택에서 단일 `sipInstanceId`를 해석하도록 바꾸고, scope를 정할 수 없으면 실행을 막는다.
- backend 실행 진입점에 `scenario + instance scope`를 전달할 수 있는 최소 API를 추가하고, 해당 scope의 reachable subgraph만 파싱/실행한다.
- 단일 instance scope 실행에서 다른 instance chain이나 미연결 node가 parse/execute에 섞이지 않도록 flow filtering 또는 동등한 server-side slicing을 추가한다.
- builder canvas/engine graph 관련 테스트를 추가해 selection-based run scope와 filtered execution contract를 고정한다.

### Success Criteria
- builder에서 특정 SIP Instance chain을 선택한 상태로 `Run`을 누르면 그 instance chain만 실행된다.
- 다른 instance chain 또는 미완성 node가 같은 scenario 안에 있어도 선택된 instance scope 실행은 `missing sipInstanceId` 때문에 실패하지 않는다.
- 선택에서 단일 instance scope를 결정할 수 없으면 실행이 시작되지 않고, 사용자가 scope를 맞춰 선택해야 한다는 피드백을 받는다.
- backend engine tests와 frontend builder tests가 통과한다.

### Non-Goals
- scenario tree 목록의 run 버튼 동작 변경
- execution toolbar 같은 다른 전역 실행 진입점 재설계
- builder validation 규칙 전면 재작성
- multi-instance 동시 실행 UX 추가

### Open Questions
- 없음. 이번 요청은 builder `Run`의 실행 범위를 단일 SIP Instance chain으로 제한하는 방향으로 충분히 명확하다.

### Suggested Validation
- `go test ./internal/engine/...`
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/lib/instance-assignment.test.ts`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 SIP Instance node를 선택한 뒤 `Run` 시 해당 chain만 실행되는지 확인
- manual: 다른 instance에 미완성 node가 있어도 선택한 instance 실행이 시작되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - backend engine binding / engine / graph filtering
  - frontend canvas run-scope resolution 및 테스트
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `internal/engine/engine.go`
  - `internal/binding/engine_binding.go`
- Likely sequential dependencies:
  - backend 실행 API와 filtering contract를 먼저 고정한 뒤 frontend run selection과 테스트를 맞추는 순서가 안전하다.
