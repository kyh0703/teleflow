# SIP Instance Register Runtime Sync

## Goal
- SIP Instance 노드가 실제 register runtime을 먼저 보여주고, register 성공 상태와 downstream chain failure를 분리해서 builder 실행 화면이 backend 순서와 맞게 보이도록 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-09-v3-sip-instance-register-runtime-sync.md`
- `docs/v3/completed/track-register-messages-in-execution-log.md`
- `internal/engine/events.go`
- `internal/engine/engine.go`
- `internal/engine/executor.go`
- `frontend/src/features/execution/types/execution.ts`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/scenario/builder/lib/execution-progress.ts`
- `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`

## Workspace
- Branch: fix/v3-sip-instance-register-runtime-sync
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend에서 SIP Instance register lifecycle용 runtime event contract를 추가하고, register start/success/failure가 command/event 실행보다 앞선 별도 상태로 emit되게 만든다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/events.go`
  - `internal/engine/engine.go`
  - `internal/engine/*_test.go`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-sip-instance-register-runtime-sync.md`
  - `internal/engine/instance_manager.go`
  - `internal/engine/executor.go`
- Checks:
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: frontend store와 SIP Instance 노드가 새 instance runtime contract를 사용하도록 바꾸고, register 성공과 downstream failure를 구분해 표시하며 관련 regression tests를 고정한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
  - `frontend/src/features/scenario/builder/lib/execution-progress.ts`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-09-v3-sip-instance-register-runtime-sync.md`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx src/features/scenario/builder/components/canvas.test.tsx`
  - `cd frontend && npm run build`
  - `manual: register-enabled scenario에서 SIP Instance가 먼저 registering/registered로 보인 뒤 MakeCall이 진행되는지 확인`
  - `manual: register 성공 후 downstream DISCONNECTED timeout이 나도 SIP Instance가 register failure처럼 보이지 않는지 확인`
- Parallel-safe: no

## Notes
- 이 slice는 register runtime visibility와 builder sync에만 집중한다.
- cleanup unregister 404 semantics나 event/command failure branch 규칙 자체는 이번 plan에서 바꾸지 않는다.
