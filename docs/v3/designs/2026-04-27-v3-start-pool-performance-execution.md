---
feature: start-pool-performance-execution
status: plan_ready
created_at: 2026-04-27T14:55:00+09:00
---

# Start Pool Performance Execution

## Goal

DN range 기반 성능 실행을 위해 기존 Start와 분리된 `Start Pool` 노드를 추가한다. Start Pool은 하나의 SIP listener/local port를 사용해 range 전체를 REGISTER하고, 연결된 MakeCall chain을 CPS, MAX_CALL, CONCURRENCY_CALL 기준으로 실행한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/designs/2026-04-13-v3-sip-instance-start-node.md`
  - `docs/v3/designs/2026-04-24-v3-start-node-pbx-required-fields.md`
  - `docs/v1/research/v1.4-core-call-stability/performance-ready-baseline.md`
- Existing system facts:
  - 현재 Start는 persisted type `sipInstance`이고 backend `ExecutionGraph.Instances`에 instance chain으로 파싱된다.
  - 현재 instance는 DN 하나와 SIP UA/listener 하나를 갖고, Start node마다 포트를 자동 할당한다.
  - MakeCall은 source instance DN으로 outbound INVITE header/contact를 만들고, command node `number`를 PBX routed target으로 해석한다.
  - scenario는 SQLite `scenarios.flow_data` JSON에 저장되므로 node data 필드는 별도 table 없이 저장 가능하다.
- User brief:
  - `StartPool` 기능이 필요하다.
  - DN 범위를 입력하면 range 전체를 REGISTER한다.
  - StartPool에 MakeCall이 연결되어 있으면 발신 DN을 라운드로빈으로 순차 호출한다.
  - 필요한 제어값은 `CPS`, `MAX_CALL`(총 콜 발생 수), `CONCURRENCY_CALL`(현재 발생 콜 수)다.
  - 포트는 Start/StartPool 모두 하나만 쓰며, local endpoint override는 옵션으로 켜면 입력창을 보여준다.
  - `CALL_SEC`, auth, `MAX_LINE`은 1차 범위에서 제외한다.

## Plan Handoff
### Scope for Planning
- 새 frontend node type은 `startPool`, UI label은 `Start Pool`로 둔다. 기존 Start의 persisted `sipInstance` type은 변경하지 않는다.
- Start Pool data는 `startDn`, `endDn`, `register`, PBX snapshot fields, `cps`, `maxCall`, `concurrencyCall`, `useCustomLocalEndpoint`, `localIp`, `localPort`, `codecs`, `color`를 가진다.
- 기존 Start에도 optional local endpoint fields를 추가한다. 토글이 꺼져 있으면 기존 자동 local port allocation을 유지한다.
- backend parser는 `sipInstance`와 `startPool`을 모두 instance source로 취급하되, StartPool에는 `StartPoolConfig`를 붙인다.
- backend runtime은 StartPool range를 materialized frontend nodes 없이 내부 member DN 목록으로 확장한다.
- REGISTER가 켜진 StartPool은 range 전체를 선등록하고, 하나라도 실패하면 실행을 시작하지 않고 실패 DN을 로그에 남긴다.
- MakeCall chain 실행 시 source DN은 range에서 round-robin으로 선택하고, MakeCall `number`는 고정 DNIS target으로 사용한다.
- StartPool call chain마다 logical call ID를 고유하게 주입해 concurrent session overwrite를 막는다.
- 기존 Event/Command chain이 통화 유지/종료를 제어한다. `CALL_SEC` 자동 종료는 구현하지 않는다.

### Success Criteria
- builder palette에서 `Start Pool`을 추가할 수 있고 properties에서 DN range, CPS, MAX_CALL, CONCURRENCY_CALL, PBX, optional local endpoint를 저장할 수 있다.
- Start와 StartPool local endpoint 옵션은 `flow_data`에 저장되고 backend 실행 시 bind/contact port에 반영된다.
- StartPool 하나는 하나의 SIP UA/listener/local port만 사용한다.
- StartPool register enabled 실행은 range 전체 REGISTER 성공 후 call scheduler를 시작한다.
- scheduler는 CPS pacing, MAX_CALL total cap, CONCURRENCY_CALL active cap, source DN round-robin을 지킨다.
- 기존 Start/sipInstance scenario load/run 동작은 유지된다.

### Non-Goals
- Start persisted type을 `instance` 등으로 rename하지 않는다.
- StartPool auth/registerAuth는 1차 범위에서 제외한다.
- `MAX_LINE`과 `CALL_SEC`는 구현하지 않는다.
- 별도 SQLite table이나 성능 dashboard를 만들지 않는다.
- UAC/UAS를 별도 node category로 나누지 않는다.

### Open Questions
- 없음. 1차 구현은 StartPool 단일 노드, fixed MakeCall target, auth 제외, Event/Command 기반 call lifecycle로 고정한다.

### Suggested Validation
- `go test ./internal/engine -run 'TestParseScenario_StartPool|TestClonePoolChainInjectsSourceDNAndUniqueCallID'`
- `go test ./internal/engine/...`
- `go test ./internal/binding/... ./internal/pkg/eventhandler/...`
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/validation.test.ts`
- `cd frontend && npm run build`
- manual: StartPool `200010-200019`, PBX `100.100.108.141:5060`, local port `8120`, CPS 1, MAX_CALL 1, CONCURRENCY_CALL 1, MakeCall `200010`으로 run하고 one-port register/call/log 동작을 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - backend graph/runtime/scheduler: `internal/engine/graph.go`, `internal/engine/engine.go`, `internal/engine/instance_manager.go`, `internal/engine/executor.go`
  - frontend schema/validation/persistence: `frontend/src/features/scenario/builder/types/scenario.ts`, `frontend/src/features/scenario/builder/lib/validation.ts`, `frontend/src/features/scenario/builder/lib/instance-assignment.ts`, save/snapshot hooks
  - frontend node UI/properties: builder palette, node renderer, properties panel/components
- Shared files to avoid touching in parallel:
  - `internal/engine/engine.go`
  - `internal/engine/instance_manager.go`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
- Likely sequential dependencies:
  - schema/parser contract first, backend scheduler second, frontend UI/persistence third, then integrated validation/build.
