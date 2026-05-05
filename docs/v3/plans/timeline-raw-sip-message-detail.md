# Timeline Raw SIP Message Detail

## Goal
- Timeline SIP request/response rows open a read-only raw SIP message detail so REGISTER and call debugging can use the exact wire text.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-05-05-v3-timeline-raw-sip-message-detail.md`
- `docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md`
- `docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md`

## Workspace
- Branch: feat/v3-timeline-raw-sip-message-detail
- Base: main
- Isolation: required
- Created by: planning

## Task Graph
### Task T1
- Goal: Backend SIP trace events carry the original raw SIP text alongside existing parsed metadata.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/events.go`
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/instance_manager_test.go`
- Read Context:
  - `docs/v3/designs/2026-05-05-v3-timeline-raw-sip-message-detail.md`
  - `internal/engine/events.go`
  - `internal/engine/instance_manager.go`
- Checks:
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: Frontend execution types/store preserve raw SIP detail without changing Timeline grouping or retention behavior.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
- Read Context:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `docs/v3/designs/2026-05-05-v3-timeline-raw-sip-message-detail.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts`
- Parallel-safe: no

### Task T3
- Goal: Timeline rows expose a click inspection UI that shows selectable, line-preserving raw SIP text and a fallback for legacy events.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Read Context:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `docs/v3/designs/2026-05-05-v3-timeline-raw-sip-message-detail.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

### Task T4
- Goal: Run integrated verification and record any remaining manual validation risk.
- Depends on:
  - T3
- Write Scope:
  - `docs/v3/plans/timeline-raw-sip-message-detail.md`
- Read Context:
  - `docs/v3/plans/timeline-raw-sip-message-detail.md`
- Checks:
  - `go test ./internal/engine -count=1`
  - `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
  - `manual: run a REGISTER + call scenario, click REGISTER/INVITE/response Timeline rows, confirm raw SIP text opens and preserves headers/body`
- Parallel-safe: no

## Notes
- Prefer inline `sipMessage.raw` because the current execution log already retains bounded in-memory SIP events and the user needs immediate current-run inspection, not durable packet search.
- Do not add dependencies.
- Keep the raw detail read-only; masking credentials is explicitly left as follow-up unless an existing masking helper already exists.
