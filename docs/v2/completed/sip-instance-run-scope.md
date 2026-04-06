# SIP Instance Run Scope

## Goal
- builder `Run` 버튼이 현재 선택에서 해석된 단일 SIP Instance chain만 실행하도록 바꾸고, 다른 instance나 미완성 node 때문에 전체 scenario 실행이 실패하지 않게 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-06-v2-sip-instance-run-scope.md`
- `docs/v2/designs/2026-04-01-v2-flow-run-instance-inference.md`
- `docs/v2/completed/flow-run-instance-inference.md`

## Workspace
- Branch: feat/v2-sip-instance-run-scope
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: builder selection에서 단일 SIP Instance run scope를 정하고, backend가 그 instance의 reachable subgraph만 파싱/실행하도록 end-to-end contract를 구현한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
  - `frontend/src/features/execution/hooks/use-engine-api.ts`
  - `frontend/wailsjs/go/binding/EngineBinding.js`
  - `frontend/wailsjs/go/binding/EngineBinding.d.ts`
  - `internal/binding/engine_binding.go`
  - `internal/engine/engine.go`
  - `internal/engine/graph.go`
  - `internal/engine/graph_test.go`
- Read Context:
  - `frontend/src/features/execution/components/execution-toolbar.tsx`
  - `frontend/src/features/scenario/builder/store/flow-editor-context.tsx`
  - `docs/v2/designs/2026-04-06-v2-sip-instance-run-scope.md`
  - `docs/v2/designs/2026-04-01-v2-flow-run-instance-inference.md`
- Checks:
  - `go test ./internal/engine/...`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/lib/instance-assignment.test.ts`
  - `cd frontend && npm run build`
  - `manual: /flow/:id에서 SIP Instance node를 선택한 뒤 Run 시 해당 chain만 실행되는지 확인`
  - `manual: 다른 instance에 미완성 node가 있어도 선택한 instance 실행이 시작되는지 확인`
- Parallel-safe: no

## Notes
- builder run만 instance-scoped로 바꾸고, scenario tree나 execution toolbar 같은 다른 실행 진입점은 이번 plan 범위 밖이다.
- shared API와 generated binding이 함께 바뀌므로 단일 task로 밀어붙이는 편이 충돌 위험이 적다.
