---
feature: timeline-preserve-sip-order
status: plan_ready
created_at: 2026-04-08T14:35:00+09:00
---

# Timeline Preserve SIP Order

## Goal

- execution timeline이 동일한 millisecond timestamp를 공유하는 SIP 이벤트에서도 실제 관측 순서를 보존해서 `ACK` 이후 cleanup과 `BYE`가 뒤따르는 흐름을 오해 없이 보여준다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
  - `docs/v3/designs/2026-04-07-v3-timeline-pbx-hop-and-clear-sip-statuses.md`
- Existing system facts:
  - `frontend/src/features/execution/components/execution-timeline.tsx`는 동일 timestamp tie에서 `request -> response`, `sent -> received` 우선 규칙으로 재정렬해서 실제 관측 순서를 덮어쓸 수 있다.
  - backend action log timestamp는 `time.Now().UnixMilli()`라서 `ACK`, cleanup, `BYE`가 같은 ms로 쉽게 뭉친다.
  - execution store는 들어온 로그를 push 순서대로 보존하지만, timeline row builder가 다시 정렬하면서 같은 ms 순서가 바뀔 수 있다.
- User brief:
  - 로그상으로는 `ACK`가 먼저인데 timeline에서는 `BYE`가 먼저 온 것처럼 보여서, 순서가 맞는지 확인했고 이제 순서 보존이 중요해졌다.

## Plan Handoff
### Scope for Planning
- backend action log payload에 monotonic `sequence`를 추가해서 같은 ms에 찍힌 SIP 이벤트도 deterministic order를 갖게 만든다.
- frontend types/store가 `sequence`를 보존하도록 확장한다.
- execution timeline row ordering은 `(timestamp, sequence)`를 우선 사용하고, `sequence`가 없는 legacy payload에서는 원래 수신 순서를 fallback으로 사용한다.
- 기존의 `sent/received`, `request/response` 기반 추측 tie-breaker가 실제 관측 순서를 덮어쓰지 않도록 제거하거나 뒤로 미룬다.
- 동일 ms에 `ACK` 다음 `BYE`가 들어온 회귀 테스트를 추가한다.

### Success Criteria
- `ACK`와 `BYE`가 같은 millisecond timestamp를 가져도 실제 수신/발행 순서가 `ACK -> BYE`라면 timeline도 같은 순서로 렌더링된다.
- backend에서 내려준 `sequence`가 frontend store와 timeline까지 손실 없이 전달된다.
- 같은 timestamp라는 이유만으로 frontend가 임의 semantic 우선순위로 SIP row를 재배열하지 않는다.

### Non-Goals
- 현재 SIP trace 범위를 넘어서 packet capture 수준의 완전한 wire correlation을 새로 만드는 작업
- execution log 전체 UI 재설계
- PBX lane 배치나 색상 체계 재작업

### Open Questions
- 없음. 이번 slice는 same-ms order preservation에만 집중한다.

### Suggested Validation
- `go test ./internal/engine -count=1`
- `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- manual: 수신 `Answer` 직후 cleanup이 붙는 시나리오에서 timeline이 `ACK` 뒤에 `BYE`를 보여주는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/engine.go`
  - `internal/engine/events.go`
  - `internal/engine/*_test.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/types/execution.ts`
- Likely sequential dependencies:
  - backend payload contract를 먼저 고정한 뒤 frontend store/timeline을 따라 맞추는 순서가 안전하다.
