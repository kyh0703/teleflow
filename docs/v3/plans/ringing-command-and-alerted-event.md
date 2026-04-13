# Ringing Command And Alerted Event

## Goal
- inbound pending dialog에 대해 `Ringing` command로 `180 Ringing` 또는 `183 Session Progress + SDP`를 보낼 수 있게 하고, 기존 `RINGING` event를 `Alerted`로 바꿔 builder/runtime naming 충돌 없이 검증 가능한 상태로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-13-v3-ringing-command-and-alerted-event.md`
- `docs/v3/completed/add-sip-respond-command.md`
- `docs/v3/completed/response-code-command-autocomplete.md`

## Workspace
- Branch: feat/v3-ringing-command-and-alerted-event
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend canonical contract를 `Ringing` command와 `Alerted` event 기준으로 고정하고, legacy `Respond`/`RINGING` 저장값 정규화가 parser/runtime에서 깨지지 않도록 기반을 정리한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/types.go`
  - `internal/engine/graph.go`
  - `internal/pkg/eventhandler/types.go`
  - `internal/binding/engine_binding.go`
  - `internal/engine/types_test.go`
  - `internal/engine/graph_test.go`
  - 필요한 backend compatibility 테스트
- Read Context:
  - `docs/v3/designs/2026-04-13-v3-ringing-command-and-alerted-event.md`
  - `docs/ARCHITECTURE.md`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
- Checks:
  - `go test ./internal/engine ./internal/pkg/eventhandler ./internal/binding -count=1`
- Parallel-safe: no

### Task T2
- Goal: executor가 pending inbound dialog에서 `filePath` 유무에 따라 `180` 또는 `183 + SDP`를 보내고, `183` 경로에서는 early media playback을 시작하며 후속 `Answer`/`Reject`/`Release`가 가능한 dialog 상태를 유지하도록 구현한다.
- Depends on:
  - T1
- Write Scope:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - 필요한 integration/runtime 테스트 파일
- Read Context:
  - `internal/engine/instance_manager.go`
  - `internal/engine/events.go`
  - `docs/v3/completed/add-sip-respond-command.md`
- Checks:
  - `go test ./internal/engine -count=1`
  - `go test ./internal/engine -run 'TestExecuteRinging|TestExecuteAnswer|TestExecuteReject|TestSupportedCommands|TestSupportedEvents' -count=1`
  - `manual: INCOMING -> Ringing -> Answer 에서 180 후 200 OK가 이어지는지 확인`
  - `manual: INCOMING -> Ringing(file) 에서 183 + SDP 후 early media가 시작되는지 확인`
- Parallel-safe: no

### Task T3
- Goal: builder contract, palette/node/properties/validation, backend contract check, test expectations을 `Ringing`/`Alerted` 기준으로 맞추고 optional media-file UX를 추가한다.
- Depends on:
  - T2
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/backend-contract.ts`
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - 필요한 builder property 컴포넌트
  - 관련 frontend 테스트 파일
- Read Context:
  - `docs/v3/designs/2026-04-13-v3-ringing-command-and-alerted-event.md`
  - `frontend/src/features/scenario/builder/components/properties/play-audio-properties.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/backend-contract.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - `cd frontend && npm run build`
  - `manual: palette에 Ringing command와 Alerted event가 보이고, Ringing에서 audio file 선택 UX가 동작하는지 확인`
- Parallel-safe: no

## Notes
- `Ringing` command 이름은 UI 용어이지만 실제 SIP 동작은 `filePath 없음 => 180 Ringing`, `filePath 있음 => 183 Session Progress + SDP`로 고정한다.
- `Alerted`는 canonical event name으로 올리되, 필요하면 legacy `RINGING` scenario load fallback은 유지한다.
