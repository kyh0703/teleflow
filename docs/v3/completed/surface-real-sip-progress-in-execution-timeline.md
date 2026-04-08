# Surface Real SIP Progress In Execution Timeline

## Goal
- execution timeline이 executor summary 대신 실제 SIP request/response 진행을 보여주고, call setup 구간에서 `INVITE`, `100 Trying`, `180 Ringing`, `200 OK`, `ACK`를 읽을 수 있는 상태로 만든다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md
- internal/engine/events.go
- internal/engine/instance_manager.go
- internal/engine/executor.go
- frontend/src/features/execution/types/execution.ts
- frontend/src/features/execution/store/execution-store.ts
- frontend/src/features/execution/components/execution-log.tsx
- frontend/src/features/execution/components/execution-timeline.tsx

## Workspace
- Branch: feat/v3-surface-real-sip-progress-in-execution-timeline
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend에서 실제 SIP read/write trace를 execution action-log `sipMessage` payload로 surface하고, call setup 구간의 misleading fake SIP payload를 정리한다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/events.go
  - internal/engine/instance_manager.go
  - internal/engine/executor.go
  - internal/engine/*_test.go
- Read Context:
  - docs/v3/designs/2026-04-06-v3-surface-real-sip-progress-in-execution-timeline.md
  - C:/Users/kyh0703/go/pkg/mod/github.com/emiago/sipgo@v1.2.0/sip/sip.go
  - C:/Users/kyh0703/go/pkg/mod/github.com/emiago/sipgo@v1.2.0/sip/parser.go
- Checks:
  - go test ./internal/engine -count=1
- Parallel-safe: no

### Task T2
- Goal: frontend가 traced SIP request/response contract를 읽어 response는 `100 Trying`/`200 OK`, request는 `INVITE`/`ACK`로 보여주고 timeline regression tests를 추가한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/execution/types/execution.ts
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/components/execution-log.tsx
  - frontend/src/features/execution/components/execution-timeline.tsx
  - frontend/src/features/execution/components/execution-timeline.test.tsx
  - frontend/src/features/execution/components/execution-log.test.tsx
  - frontend/src/features/execution/store/execution-store.test.ts
- Read Context:
  - frontend/src/features/execution/components/execution-timeline.tsx
  - frontend/src/features/execution/components/execution-log.tsx
  - frontend/src/features/execution/types/execution.ts
- Checks:
  - cd frontend && npx vitest run src/features/execution/store/execution-store.test.ts src/features/execution/components/execution-log.test.tsx src/features/execution/components/execution-timeline.test.tsx
- Parallel-safe: no

## Notes
- registration traffic까지 모두 보여주면 noise가 커질 수 있으므로 first slice는 call-control 관련 SIP methods 중심으로 trace filter를 둔다.
