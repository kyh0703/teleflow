# Backend Log Bridge Plan

**Goal**
실행 콘솔이 `scenario:action-log`만 보여주는 현재 구조를 보완해서, 백엔드 바인딩 로그와 `diago/sipgo` 내부 로그도 Execution Log로 브리지한다. 최소 범위로 앱 내부 오류와 listen/register 같은 시스템 로그를 콘솔에서 확인 가능하게 만든다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `internal/engine/events.go`
- `internal/engine/instance_manager.go`
- `internal/binding/engine_binding.go`
- `internal/binding/scenario_binding.go`
- `internal/binding/media_binding.go`
- `frontend/src/features/execution/store/execution-store.ts`

**Milestone Scope**
- In:
  - backend/binding 로그를 execution log 이벤트로 브리지
  - `diago/sipgo` logger를 execution log 이벤트로 브리지
  - 로그 source 태그(`action`, `backend`, `library`)를 payload와 UI에 추가
  - 기존 action log 포맷과 호환되는 payload 유지
  - Go 테스트 및 빌드 검증
- Out:
  - frontend 로그 UI 재설계
  - 외부 파일/시스템 로그 수집

**Success Criteria**
- `Listening on transport ...` 같은 라이브러리 로그가 Execution Log에 나타난다.
- binding 계층의 info/warning/error 로그도 Execution Log에 나타난다.
- 기존 시나리오 action log 동작은 유지된다.
- Execution Log에서 source 태그로 action/backend/library를 구분할 수 있다.
- Go 테스트가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-23-backend-log-bridge.md`
  - `internal/logbridge/logbridge.go`
- Modify:
  - `internal/engine/instance_manager.go`
  - `internal/engine/engine.go`
  - `internal/binding/engine_binding.go`
  - `internal/binding/scenario_binding.go`
  - `internal/binding/media_binding.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
- Test:
  - `go test ./...`
  - `npm.cmd --prefix frontend run build`

## Task 1: Bridge Backend Logs Into Execution Log
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- 현재 execution log가 `scenario:action-log`만 구독함을 확인한다.
**Exit criteria:**
- backend/binding/diago 로그가 execution log 이벤트로 브리지된다.

- [x] Add a shared backend log bridge and wire it into engine instances and bindings.
  - Files:
    - `internal/logbridge/logbridge.go`
    - `internal/engine/instance_manager.go`
    - `internal/engine/engine.go`
    - `internal/binding/engine_binding.go`
    - `internal/binding/scenario_binding.go`
    - `internal/binding/media_binding.go`
  - Run:
    - `go test ./...`
  - Expected:
    - Execution Log receives backend and library log messages without frontend contract changes.
  - Verification result:
    - 완료. `logbridge` 패키지로 Wails runtime 로그와 execution log 이벤트 발행을 공통화했고, `InstanceManager`가 `diago.WithLogger(...)`로 instance별 `slog` logger를 주입하도록 연결했다. binding 계층도 공용 helper를 사용해 info/warning/error 로그를 같은 형식으로 브리지한다.
  - Commit plan:
    - Code commit draft: `feat: (step 1) bridge backend logs into execution console`
    - Docs commit draft: `docs: (step 1) record backend log bridge verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Task 2: Add Source Tags To Execution Log
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- backend/library logs already flow through the existing action log event shape.
**Exit criteria:**
- payload carries a source tag and UI renders it compactly.

- [x] Add `source` metadata to backend and action logs, then render a compact badge in Execution Log.
  - Files:
    - `internal/logbridge/logbridge.go`
    - `internal/engine/events.go`
    - `frontend/src/features/execution/types/execution.ts`
    - `frontend/src/features/execution/store/execution-store.ts`
    - `frontend/src/features/execution/components/execution-log.tsx`
  - Run:
    - `go vet ./...`
    - `go test ./internal/binding ./internal/logbridge ./internal/scenario`
    - `npm.cmd --prefix frontend run build`
  - Expected:
    - Execution Log shows `ACTION`, `BACKEND`, `LIB` source tags without breaking existing rendering.
  - Verification result:
    - 완료. action logs는 `source=action`, binding/runtime bridge logs는 `source=backend`, `diago/sipgo` `slog` bridge logs는 `source=library`를 넣도록 정리했다. frontend store는 source가 없는 구버전 payload도 `action` 또는 `backend`로 추론하고, Execution Log는 `ACTION`, `BACKEND`, `LIB` 배지를 렌더링한다.
  - Commit plan:
    - Code commit draft: `feat: (step 2) add source tags to execution log`
    - Docs commit draft: `docs: (step 2) record execution log source tag verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Integration
- direct execution only
- payload shape stays compatible with the existing frontend `ActionLogEvent`

## Execution Progress Summary
- Completed tasks:
  - Task 1: Bridge Backend Logs Into Execution Log
  - Task 2: Add Source Tags To Execution Log
- In-progress tasks:
  - none
- Open blockers:
  - `go test ./...` full suite는 기존 `TestIntegration_V1_0_Compatibility` failure (`register requires PBX host`) 때문에 green 상태가 아님

**Ready for finish:** no

## Finish Entry Criteria
- backend/binding logs are visible in Execution Log
- `diago/sipgo` info/error logs are visible in Execution Log
- `go test ./...` has been executed and recorded

## Handoff to Finish
- Verification evidence:
  - `go vet ./...` -> success
  - `go test ./internal/binding ./internal/logbridge ./internal/scenario` -> success
  - `go test ./internal/engine -run TestInstanceManager -count=1` -> success
  - `npm.cmd --prefix frontend run build` -> `tsc && vite build`, `✓ built in 4.36s`
  - `go test ./...` -> failed at `internal/engine/integration_test.go:1128`, `TestIntegration_V1_0_Compatibility`: `instance inst-a register failed: register requires PBX host`
- Commit list:
  - none in this session
- Docs updated:
  - `docs/exec-plans/active/2026-03-23-backend-log-bridge.md`
  - `internal/logbridge/logbridge.go`
  - `internal/engine/instance_manager.go`
  - `internal/engine/engine.go`
  - `internal/binding/engine_binding.go`
  - `internal/binding/scenario_binding.go`
  - `internal/binding/media_binding.go`
  - `internal/engine/events.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
- Follow-up candidates:
  - none
