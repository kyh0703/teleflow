# Timeline Register Events Missing

## Goal
- Runtime log에 존재하는 DN 1000/1001 REGISTER request/response를 footer Timeline Register section에 DN별로 빠짐없이 표시한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-06-v3-timeline-register-events-missing.md
- docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md
- docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md
- docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md

## Workspace
- Branch: fix/v3-timeline-register-events-missing
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: supplied runtime sequence shape를 frontend regression test로 재현하고, Register Timeline stream/grouping이 DN 1000/1001의 REGISTER request/response를 모두 유지하도록 수정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-05-06-v3-timeline-register-events-missing.md`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
  - `manual: DN 1000/1001 register + call scenario 실행 후 Timeline Register section에 1000/1001이 모두 보이고 각 카드에 REGISTER + 200 OK가 보이는지 확인`
- Parallel-safe: no

### Task T2
- Goal: frontend 재현 결과 backend register trace payload의 `instanceId`, `method`, `Call-ID` shape가 원인으로 확인되면 backend trace emission contract를 최소 보정하고 regression test를 추가한다.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/events.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/register_test.go`
  - `internal/engine/integration_test.go`
- Read Context:
  - `frontend/src/features/execution/types/execution.ts`
  - `docs/v3/designs/2026-04-20-v3-register-sip-trace-footer-timeline.md`
- Checks:
  - `rtk go test ./internal/engine/...`
  - `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 현재 root worktree에는 unrelated dirty 파일이 있다. exec-plan worktree에서는 plan branch 범위 파일만 수정한다.
- 사용자가 첨부한 screenshot의 `1001 Register` 카드 `1 msgs`는 Register section에 response 1개만 들어온 상태를 의미하므로, store stream retention/classification부터 검증한다.
- cleanup unregister REGISTER traffic은 이미 SIP trace로 들어오면 Register group에 순서대로 표시하는 것을 기본값으로 둔다. 숨겨야 할 UX 요구가 생기면 별도 design으로 분리한다.
