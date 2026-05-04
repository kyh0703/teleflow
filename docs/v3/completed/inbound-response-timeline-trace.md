# Inbound Response Timeline Trace

## Goal
- Incoming 이후 Ringing/Answer가 보낸 `180 Ringing`, `200 OK` response를 Timeline call group에서 확인 가능하게 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-04-v3-inbound-response-timeline-trace.md
- docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md
- docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md
- docs/v3/designs/2026-04-08-v3-timeline-preserve-sip-order.md
- internal/engine/executor.go
- internal/engine/executor_test.go
- frontend/src/features/execution/components/execution-timeline.tsx

## Workspace
- Branch: fix/v3-inbound-response-timeline-trace
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Ringing/Answer inbound SIP response action logs에 Timeline이 소비할 수 있는 complete response payload를 싣는다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/executor.go
  - internal/engine/executor_test.go
- Read Context:
  - docs/v3/designs/2026-05-04-v3-inbound-response-timeline-trace.md
  - internal/engine/events.go
  - internal/engine/engine.go
- Checks:
  - `go test ./internal/engine -run "TestExecuteAnswer|TestExecuteRinging" -count=1`
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: frontend Timeline test로 inbound INVITE call group에 180/200 response progression이 렌더링되는 계약을 고정한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/execution/components/execution-timeline.test.tsx
- Read Context:
  - frontend/src/features/execution/components/execution-timeline.tsx
  - frontend/src/features/execution/types/execution.ts
  - docs/v3/designs/2026-05-04-v3-inbound-response-timeline-trace.md
- Checks:
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/components/execution-timeline.test.tsx`
  - `npm --prefix frontend run build`
- Parallel-safe: no

### Task T3
- Goal: backend/frontend 통합 검증과 graph update를 수행한다.
- Depends on:
  - T2
- Write Scope:
  - none
- Read Context:
  - docs/v3/plans/inbound-response-timeline-trace.md
- Checks:
  - `go test ./internal/engine -count=1`
  - `npm --prefix frontend exec vitest run -- --root frontend src/features/execution/components/execution-timeline.test.tsx src/features/execution/store/execution-store.test.ts`
  - `npm --prefix frontend run build`
  - `graphify update .`
  - manual: Incoming -> Ringing -> Answer scenario Timeline에 `180 Ringing`, `200 OK`가 1001 call group에 보이는지 확인한다.
- Parallel-safe: no

## Notes
- 이번 변경은 backend action-log payload 보강이다.
- 실제 SIP 제어 동작은 변경하지 않는다.
- low-level SIP trace와 중복될 가능성은 이후 tracer가 response를 emit하기 시작할 때 별도 dedupe로 다룬다.
