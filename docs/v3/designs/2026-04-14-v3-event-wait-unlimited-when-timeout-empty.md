---
feature: event-wait-unlimited-when-timeout-empty
status: plan_ready
created_at: 2026-04-14T19:05:00+09:00
---

# Event Wait Unlimited When Timeout Empty

## Goal

- event node의 현재 기본 10초 fallback을 재검토해, 사용자가 timeout을 직접 입력한 경우에만 그 값을 사용하고 비워 둔 경우에는 무제한 대기로 해석할 수 있는지 검토하고, 안전한 범위로 구현 방향을 고정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/lib/event-defaults.ts`는 `Incoming`과 `Timeout` event에 timeout이 비어 있으면 `10000ms`를 주입한다.
  - `frontend/src/features/scenario/builder/lib/validation.ts`는 현재 `Incoming`과 `Timeout` event에 positive timeout을 강제한다.
  - `internal/engine/graph.go`는 event timeout 필드가 비어 있어도 parser 단계에서 `10000ms` 기본값을 넣는다.
  - `internal/engine/executor.go`의 `executeEvent`도 `node.Timeout <= 0`이면 다시 `10s`를 fallback으로 사용한다.
  - runtime에서 timeout은 단순 UI 값이 아니라 event failure branch, action log, scenario completion semantics에 직접 관여한다.
  - 특히 `Timeout` event는 “딜레이 노드”라서 비어 있을 때 무제한 대기로 바꾸면 사실상 영구 블로킹 노드가 된다.
- User brief:
  - `우리 event들 기다리는시간 기본 10초로되있는데 사용자가 입력하면 그시간을 기다리고 입력시간이 없으면 무제한 기다리는걸로 바꾸면 문제가있을까?`

## Plan Handoff
### Scope for Planning
- blanket change 대신 `wait-for-external-event` 계열과 `Timeout` delay event를 분리해 다룬다.
- `Incoming`, `Disconnected`, `Connected`, `Held`, `Retrieved`, `Transferred`, `DTMFReceived`처럼 “무언가를 기다리는” event는 timeout 미입력 시 무제한 대기를 허용할지 검토한다.
- `Timeout` event는 explicit positive timeout을 계속 요구하는 방향을 기본안으로 둔다.
- frontend default injection, validation, backend parser/runtime fallback, 테스트 계약을 함께 정리한다.
- UI/로그에서 무제한 대기 상태가 분명히 보이도록 copy 또는 summary contract 필요 여부를 판단한다.

### Success Criteria
- 어떤 event가 blank timeout일 때 infinite wait를 허용하고, 어떤 event는 여전히 explicit timeout이 필요한지 계약이 문서와 테스트에 명확히 고정된다.
- wait-type event에 blank timeout을 허용하면 parser/runtime이 더 이상 10초 fallback으로 덮어쓰지 않는다.
- `Timeout` event는 의도치 않은 영구 block을 만들지 않도록 explicit timeout 요구를 유지하거나, 그에 준하는 별도 정책이 있다.
- event timeout failure branch, scenario completion, manual stop 동작에 회귀가 없다.

### Non-Goals
- 전체 event/state machine 재설계
- manual stop UX 전체 재작업
- 모든 command timeout 정책을 event와 같이 통합하는 작업
- SIP protocol semantics 자체 변경

### Open Questions
- blank timeout을 허용할 event 범위를 `Incoming`만으로 제한할지, 모든 wait-type event로 넓힐지 결정이 필요하다.
- infinite wait 상태를 canvas/node summary/action log에서 어떻게 표시할지 여부를 정해야 한다.
- 기존 저장된 scenario의 missing timeout을 새 semantics로 해석할 때, 과거 10초 fallback 의도를 깨지 않는 migration 기준이 필요한지 판단해야 한다.

### Suggested Validation
- `go test ./internal/engine -run "TestParseScenario|TestExecuteWaitSIPEvent|TestIntegration_EventTimeout" -count=1`
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/event-defaults.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `cd frontend && npm run build`
- `manual: timeout을 비운 wait event가 실제로 무기한 대기하고, manual stop 시 정상 정리되며, Timeout event는 여전히 explicit delay 없이는 저장/실행되지 않는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/lib/event-defaults.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - 먼저 “blank timeout semantics”를 event type별로 고정한 뒤 frontend validation/default와 backend parser/runtime fallback을 같은 계약으로 맞추는 순서가 안전하다.
