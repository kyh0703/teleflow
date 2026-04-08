# Footer SIP Log Label And Format

## Goal
- footer execution log에서 SIP trace row를 `SIP` source로 분리하고, `REGISTER`/response 로그를 `[Send] REGISTER -> call={callID}`처럼 짧고 읽기 쉬운 포맷으로 표시하는 vertical slice를 구현하고 검증한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-footer-sip-log-label-and-format.md`
- `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
- `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
- `internal/engine/engine.go`
- `frontend/src/features/execution/types/execution.ts`
- `frontend/src/features/execution/store/execution-store.ts`
- `frontend/src/features/execution/components/execution-log.tsx`
- related execution log/store tests

## Workspace
- Branch: feat/v3-footer-sip-log-label-and-format
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: traced SIP action-log payload를 `SIP` source로 승격하고, footer execution log가 SIP row에서 `[Send]/[Recv]`, request/response label, `call={callID}` 규칙을 사용하도록 렌더링과 테스트를 정리한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/engine.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-log.test.tsx`
  - `frontend/src/features/execution/store/execution-store.test.ts`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-footer-sip-log-label-and-format.md`
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
  - `internal/engine/engine.go`
  - `frontend/src/features/execution/components/execution-log.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/execution/components/execution-log.test.tsx src/features/execution/store/execution-store.test.ts`
  - `cd frontend && npm run build`
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

## Notes
- timeline 동작을 건드리지 않고 footer log readability와 source badge 구분만 해결하는 최소 slice로 유지한다.
