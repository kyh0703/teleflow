# SIP Instance ID Payload Cleanup Plan

**Goal**
프런트엔드가 command/event 노드 `data.sipInstanceId`를 저장 payload에 남기지 않도록 정리한다. 인스턴스 소속은 그래프 연결에서 추론하고, 기존 legacy 데이터에 필드가 있어도 로드 시 제거한다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `internal/engine/graph.go`
- `internal/engine/graph_test.go`
- `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- `frontend/src/features/scenario/builder/lib/validation.ts`
- `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
- `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
- `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`

**Milestone Scope**
- In:
  - command/event node payload에서 `sipInstanceId` 제거
  - legacy scenario load 시 `sipInstanceId` scrub
  - 프런트 node label / validation을 edge-based instance inference로 전환
  - 관련 frontend/backend 회귀 테스트 및 build 검증
- Out:
  - backend 실행 모델 재설계
  - scenario edge UX 전면 리디자인
  - legacy docs 대규모 정리

**Success Criteria**
- 새로 저장되는 scenario JSON의 command/event node data에 `sipInstanceId`가 없다.
- 기존 scenario JSON에 `sipInstanceId`가 있어도 로드 후 프런트 동작이 유지된다.
- node label과 validation이 stored `sipInstanceId` 없이도 인스턴스 소속을 올바르게 계산한다.
- 관련 frontend 테스트와 build가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-23-sip-instance-id-payload-cleanup.md`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
- Modify:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`
- Test:
  - `go test ./internal/engine -run 'TestParseScenario_(MissingInstanceId|PropagatesInstanceIDThroughChain|RejectsCrossInstanceMerge)' -count=1`
  - `./node_modules/.bin/vitest run src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/lib/validation.test.ts`
  - `npm.cmd --prefix frontend run build`

## Task 1: Remove Stored sipInstanceId From Scenario Node Payloads
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- backend graph parser already supports instance inference from graph structure.
**Exit criteria:**
- frontend save/load path no longer persists `data.sipInstanceId` for command/event nodes.

- [x] Scrub legacy `sipInstanceId` on load and omit it on save.
  - Files:
    - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
    - `frontend/src/features/scenario/builder/types/scenario.ts`
  - Run:
    - `./node_modules/.bin/vitest run src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/lib/validation.test.ts`
  - Expected:
    - command/event node data stays free of stored `sipInstanceId`.
  - Verification result:
    - 완료. `parseFlowJSON()`와 `toFlowJSON()` 모두 `stripStoredSipInstanceIds()`를 거치도록 바꿨고, SIP Instance 연결 시 command/event node data에 `sipInstanceId`를 다시 쓰지 않도록 정리했다. 기존 legacy scenario JSON은 load 시 자동 scrub된다.
  - Commit plan:
    - Code commit draft: `refactor: (step 1) remove stored sip instance ids from scenario nodes`
    - Docs commit draft: `docs: (step 1) record sip instance payload cleanup verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Task 2: Align Frontend Rendering And Validation With Graph-Based Inference
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- save/load path no longer relies on stored `sipInstanceId`.
**Exit criteria:**
- node rendering, properties, and validation infer instance ownership from nodes+edges.

- [x] Add shared frontend instance inference and move node UI/validation to it.
  - Files:
    - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
    - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
    - `frontend/src/features/scenario/builder/lib/validation.ts`
    - `frontend/src/features/scenario/builder/lib/validation.test.ts`
    - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
    - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
    - `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`
  - Run:
    - `go test ./internal/engine -run 'TestParseScenario_(MissingInstanceId|PropagatesInstanceIDThroughChain|RejectsCrossInstanceMerge)' -count=1`
    - `./node_modules/.bin/vitest run src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/lib/validation.test.ts`
    - `npm.cmd --prefix frontend run build`
  - Expected:
    - UI and validation remain correct without persisting `sipInstanceId`.
  - Verification result:
    - 완료. `instance-assignment` helper가 SIP Instance -> command/event chain과 `INCOMING.number -> DN` 매핑을 따라 frontend instance ownership을 계산한다. command/event node card와 properties 패널은 이 계산 결과를 read-only로 표시하고, validation도 graph-based inference 및 multi-instance merge conflict를 같은 규칙으로 검사한다.
  - Commit plan:
    - Code commit draft: `refactor: (step 2) infer frontend sip instance ownership from graph`
    - Docs commit draft: `docs: (step 2) record graph-based instance inference verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Integration
- direct execution only
- frontend inference rules must remain compatible with backend `ParseScenario()` behavior

## Execution Progress Summary
- Completed tasks:
  - Task 1: Remove Stored sipInstanceId From Scenario Node Payloads
  - Task 2: Align Frontend Rendering And Validation With Graph-Based Inference
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for finish:** yes

## Finish Entry Criteria
- scenario save/load no longer persists command/event `sipInstanceId`
- frontend validation/rendering uses graph-based inference
- required tests/build have been executed and recorded

## Handoff to Finish
- Verification evidence:
  - `go test ./internal/engine -run 'TestParseScenario_(MissingInstanceId|PropagatesInstanceIDThroughChain|RejectsCrossInstanceMerge)' -count=1` -> `ok  	sipflow/internal/engine	0.730s`
  - `./node_modules/.bin/vitest run src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/lib/validation.test.ts` -> `Test Files 2 passed`, `Tests 9 passed`
  - `npm --prefix frontend run build` -> `tsc && vite build`, `✓ built in 1.33s`
- Commit list:
  - none in this session
- Docs updated:
  - `docs/exec-plans/active/2026-03-23-sip-instance-id-payload-cleanup.md`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.test.ts`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/lib/validation.test.ts`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/event-properties.tsx`
- Follow-up candidates:
  - tighten canvas connection rules so cross-instance merges are blocked before validation
