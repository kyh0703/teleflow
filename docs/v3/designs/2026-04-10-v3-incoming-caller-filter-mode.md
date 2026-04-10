---
feature: incoming-caller-filter-mode
status: plan_ready
created_at: 2026-04-10T16:05:00+09:00
---

# Incoming Caller Filter Mode

## Goal
- `INCOMING` 이벤트가 사용자가 바로 이해할 수 있는 방식으로 `아무 INVITE나 수신`과 `특정 발신자 번호만 수신`을 둘 다 지원하게 만든다. 현재 backend가 이미 갖고 있는 `빈 number = any caller`, `채운 number = exact caller match` 계약은 유지하되, UI/validation/문구를 그 계약에 맞춰 정리해서 "번호를 써도 의미가 없는 것처럼 보이는" 상태를 없앤다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/completed/incoming-number-binding.md`
- Existing system facts:
  - `internal/engine/executor.go`의 `matchesIncomingNumber`는 `expected == ""`이면 무조건 통과시키고, 값이 있으면 `FromUser()`와 exact match를 비교한다. 현재 runtime 의미는 "caller filter"이지 "callee/DN filter"가 아니다.
  - `internal/engine/executor_test.go`에도 `empty expected accepts any caller`, `exact caller match` 케이스가 있어 backend 계약은 이미 고정돼 있다.
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`는 `INCOMING` 입력 라벨을 그냥 `Number`로만 보여주고, summary도 `Wait for <number>`라서 사용자가 caller/callee 의미를 구분하기 어렵다.
  - `frontend/src/features/scenario/builder/lib/validation.ts`는 아직 `INCOMING event requires a Number`를 강제해서 runtime wildcard semantics와 충돌한다.
  - `docs/v2/completed/incoming-number-binding.md`에서 `INCOMING.number`는 SIP Instance ownership과 분리된 filter 값으로 정리돼 있으므로, 이번 slice에서 다시 DN binding으로 되돌리면 안 된다.
- User brief:
  - Incoming Call 노드에 Number를 입력해도 체감상 아무 INVITE나 성공하는 것처럼 보인다.
  - 사용자 편의상 "전체 수신"과 "특정 번호만 수신" 둘 다 자연스럽게 지원해야 한다.
  - 어떤 구성이 가장 덜 헷갈리고 유지보수하기 좋은지 먼저 정리해 달라.

## Plan Handoff
### Scope for Planning
- `INCOMING`에 명시적 match mode를 추가한다.
  - 권장안: `any_caller` / `caller_number`
  - 기본값은 `any_caller`
  - `caller_number`일 때만 caller number 입력 필드를 노출한다.
- legacy scenario 호환을 유지한다.
  - persisted node에 `matchMode`가 없고 `number`만 있으면 `caller_number`로 해석한다.
  - `matchMode`도 없고 `number`도 비어 있으면 `any_caller`로 해석한다.
- UI copy를 generic `Number`에서 `Caller Number` 또는 `Match Caller Number`로 바꾸고, summary/log에도 wildcard vs filtered 의미가 드러나게 만든다.
- validation을 runtime contract에 맞춘다.
  - timeout은 계속 필수
  - number는 `caller_number` 모드일 때만 필수
- backend matching target은 이번 slice에서 계속 `FromUser()`로 유지한다. `To`, Request-URI, Called DN 매칭까지 한 번에 넣지 않는다.
- backend/frontend regression test에 wildcard, exact caller match, mismatch timeout, legacy node compatibility를 추가한다.

### Success Criteria
- 새 `INCOMING` 노드는 사용자가 설정만 보고도 `아무 발신자 허용`인지 `특정 발신자만 허용`인지 즉시 이해할 수 있다.
- 기존 저장 시나리오 중 `number`만 채워져 있던 `INCOMING` 노드는 추가 마이그레이션 없이 기존 caller filter 의미를 유지한다.
- 새 시나리오에서는 `INCOMING` number를 비워도 validation error 없이 "아무 INVITE나 대기" 구성이 가능하다.
- mismatch caller가 들어오면 노드가 즉시 성공하지 않고 reject/ignore 후 timeout 또는 다음 올바른 caller를 기다리는 동작이 test로 고정된다.
- UI 문구가 SIP Instance Number, callee number, caller filter를 혼동시키지 않는다.

### Non-Goals
- `INCOMING`에 called number, Request-URI user, 헤더 조건 등 다중 SIP filter를 한 번에 추가하지 않는다.
- SIP Instance assignment나 incoming routing 아키텍처 전체를 다시 설계하지 않는다.
- `Answer`, `Respond`, dialog lifetime 같은 이미 정리된 inbound dialog lifecycle 계약은 이번 slice에서 바꾸지 않는다.

### Open Questions
- 없음. 이번 slice는 "any caller"와 "specific caller"를 명시적으로 드러내는 최소 범위로 고정한다.

### Suggested Validation
- `go test ./internal/engine -run "TestMatchesIncomingNumber|TestParseScenario|TestExecuteIncoming" -count=1`
- `go test ./internal/engine -count=1`
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/lib/validation.test.ts`
- `cd frontend && npm run build`
- `manual: INCOMING을 any caller로 두면 아무 INVITE나 통과하고, specific caller로 두면 다른 caller는 ignore/reject 후 timeout 되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/*_test.go`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - related frontend tests
- Shared files to avoid touching in parallel:
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - backend가 legacy compatibility와 match mode 해석 규칙을 먼저 고정
  - 그 다음 frontend UI/validation을 같은 계약으로 맞춤
  - 마지막에 문구/README/manual contract를 정리
