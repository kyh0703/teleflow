# Separate Register and Call Timeline Streams

## Goal
- register timeline source와 call timeline source를 분리하고, initial register trace reset 문제까지 함께 정리한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-separate-register-and-call-timeline-streams.md`

## Workspace
- Branch: fix-v3-register-call-timeline-separation
- Base: main
- Isolation: unavailable in current environment
- Created by: manual fix-bug fallback

## Task Graph
### Task T1
- Goal: traced SIP response payload가 request method를 포함하도록 backend contract를 보강한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/events.go`
  - `internal/engine/executor_test.go`
- Checks:
  - `rtk go test ./internal/engine/...`
- Parallel-safe: no

### Task T2
- Goal: execution store에서 register/call timeline stream을 분리하고 run start reset timing을 보정한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/store/execution-store.test.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/store/execution-store.test.ts`
- Parallel-safe: no

### Task T3
- Goal: execution timeline이 register stream은 instance-based, call stream은 call-id-based로 각각 렌더링하도록 갱신한다.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/execution/components/execution-timeline.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 현재 환경에서는 `planning`/`exec-plan` 자동화가 없어서 manual handoff로 진행한다.
- 핵심 계약은 “register trace는 instance 기준, call trace는 call-id 기준, run reset은 pre-start register를 지우지 않음”이다.
