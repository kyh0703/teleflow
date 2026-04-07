# Timeline PBX Hop And Clear SIP Statuses

## Goal
- execution timeline에서 SIP message 흐름을 `SIP instance <-> PBX` hop으로 보이게 바꾸고, label을 `180 Ringing`, `200 OK`, `ACK`처럼 명확하게 렌더링하는 vertical slice를 구현하고 검증한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-07-v3-timeline-pbx-hop-and-clear-sip-statuses.md
- docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md
- frontend/src/features/execution/components/execution-timeline.tsx
- frontend/src/features/execution/store/execution-store.ts
- frontend/src/features/execution/types/execution.ts

## Workspace
- Branch: feat/v3-timeline-pbx-hop
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: timeline lane model과 SIP label formatter를 정리해서 다중 instance 렌더링이 P2P 추측 대신 `instance <-> PBX` hop을 그리도록 바꾸고, response/request label을 읽기 쉬운 문구로 바꾼다.
- Depends on:
  - none
- Write Scope:
  - frontend/src/features/execution/components/execution-timeline.tsx
- Read Context:
  - docs/v3/designs/2026-04-07-v3-timeline-pbx-hop-and-clear-sip-statuses.md
  - docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md
  - frontend/src/features/execution/store/execution-store.ts
  - frontend/src/features/execution/types/execution.ts
- Checks:
  - manual: 두 SIP instance 사이에서 timeline이 `SIP - PBX - SIP` 구조로 보이고 label이 `180 Ringing`, `200 OK` 형태인지 확인
- Parallel-safe: no

### Task T2
- Goal: execution timeline 회귀를 막는 component test를 추가 또는 갱신하고 frontend build가 통과하도록 검증한다.
- Depends on:
  - T1
- Write Scope:
  - frontend/src/features/execution/components/execution-timeline.test.tsx
  - frontend/package-lock.json
- Read Context:
  - frontend/src/features/execution/components/execution-timeline.tsx
  - frontend/src/layouts/flow-layout.test.tsx
  - frontend/package.json
- Checks:
  - cd frontend && npx vitest run src/features/execution/components/execution-timeline.test.tsx
  - cd frontend && npm run build
- Parallel-safe: no

## Notes
- 현재 payload에 실제로 없는 `100 Trying`이나 `ACK`는 frontend가 합성하지 않는다.
- 이미 dirty 상태인 root workspace에서는 구현하지 않고, linked worktree에서만 코드를 수정한다.
