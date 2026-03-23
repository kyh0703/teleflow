# Easy Connect Node Handles Plan

**Goal**
React Flow 공식 `Easy Connect` 예제와 `../flow-front`의 `node-handle` 패턴을 참고해, SIPFLOW 노드 핸들을 "보이는 도크"가 아니라 **노드 전체를 덮는 invisible overlay handle**로 바꾼다. edge는 기존 교차점 계산을 유지해서 노드 외곽에서 붙는 것처럼 보이게 하고, 연결 상태는 z-index와 node highlight로만 드러나게 만든다.

**References**
- `docs/AGENTS.md`
- `docs/PLANS.md`
- `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- `frontend/src/features/scenario/builder/components/limit-handle.tsx`
- `frontend/src/features/scenario/builder/components/connection-line.tsx`
- `frontend/src/features/scenario/builder/edges/branch-edge.tsx`
- `frontend/src/features/scenario/builder/lib/easy-connection.ts`
- `../flow-front/src/app/(afterLogin)/sub-flows/[id]/_utils/easy-connection.ts`
- `../flow-front/src/app/(afterLogin)/sub-flows/[id]/_components/xyflow/node/component-node.tsx`
- `../flow-front/src/app/(afterLogin)/sub-flows/[id]/_components/xyflow/tools/connection-line.tsx`
- `https://reactflow.dev/examples/nodes/easy-connect`

**Milestone Scope**
- In:
  - command/event/sipInstance node shell에 invisible full-node easy-connect handle 도입
  - source/target handle 렌더 타이밍과 z-index를 `flow-front` 패턴으로 정리
  - node body drag handle을 분리해서 이동과 연결을 동시에 가능하게 조정
  - connection line에서 handle처럼 보이는 dot/halo 제거
  - local CSS 파일 정리 및 Tailwind utility 기반 handle 구성으로 단순화
  - 관련 frontend 테스트/build 검증
- Out:
  - edge reconnect UX 전체 구현
  - graph validation 규칙 변경
  - node content/layout 전면 리디자인

**Success Criteria**
- 핸들은 사용자 눈에 보이지 않는다.
- 노드 본문 드래그는 유지되고, 연결은 양 끝 invisible handle 영역에서 시작된다.
- source handle은 연결 시작 중 숨고, target handle은 보이지 않게 유지되되 active target 시 z-index로 동작한다.
- 기존 branch edge 교차점 계산과 시각적으로 충돌하지 않는다.
- frontend 테스트와 build가 통과한다.

## Planned Files
- Create:
  - `docs/exec-plans/active/2026-03-23-easy-connect-node-handles.md`
- Modify:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/connection-line.tsx`
  - `frontend/src/features/scenario/builder/components/limit-handle.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/index.css`
  - `frontend/src/main.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Test:
  - `./node_modules/.bin/vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `npm --prefix frontend run build`

## Task 1: Move Node Handles To Easy-Connect Side Anchors
**Parallelizable:** No
**Owner:** main implementer
**Status:** done
**Entry criteria:**
- current node shell still uses top/bottom handles.
**Exit criteria:**
- node shell uses invisible easy-connect overlays without breaking drag interactions.

- [x] Replace visible handle UI with invisible full-node easy-connect overlays and separate body drag handle.
  - Files:
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
    - `frontend/src/features/scenario/builder/components/connection-line.tsx`
    - `frontend/src/features/scenario/builder/components/limit-handle.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.tsx`
    - `frontend/src/index.css`
    - `frontend/src/main.tsx`
    - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
    - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - Run:
    - `./node_modules/.bin/vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/lib/validation.test.ts`
    - `npm --prefix frontend run build`
  - Expected:
    - Nodes use invisible overlay handles while node body dragging still works.
  - Verification result:
    - 완료. `NodeShell`의 visible side dock/halo UI를 제거하고 Tailwind utility class 기반 invisible overlay handle로 교체했다. handle은 `left/top/width/height/transform`를 모두 덮어써 노드 전체를 덮는 easy-connect hit area로 맞췄고, 노드 본문은 `.node-drag-handle` selector를 통해 별도 drag handle로 분리했다. `use-flow-editor-controller`와 `Canvas`는 새/로드된 node에 drag handle selector를 유지하도록 맞췄다. `style.css`와 `App.css`는 제거하고 필요한 base/font 설정만 `index.css`로 흡수했다.
  - Commit plan:
    - Code commit draft: `feat: (step 1) adopt easy-connect side handles for flow nodes`
    - Docs commit draft: `docs: (step 1) record easy-connect handle verification`
  - Commit evidence:
    - Code: not committed in this session
    - Docs: not committed in this session

## Integration
- direct execution only
- new handle placement must remain compatible with `branch-edge.tsx` intersection-based edge geometry

## Execution Progress Summary
- Completed tasks:
  - Task 1: Move Node Handles To Easy-Connect Side Anchors
- In-progress tasks:
  - none
- Open blockers:
  - none

**Ready for finish:** yes

## Finish Entry Criteria
- node handles are invisible overlays and behavior matches the intended easy-connect model
- node drag remains available via body drag-handle while connections still work
- required tests/build have been executed and recorded

## Handoff to Finish
- Verification evidence:
  - `./node_modules/.bin/vitest run src/features/scenario/builder/components/canvas.test.tsx src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx src/features/scenario/builder/lib/instance-assignment.test.ts src/features/scenario/builder/lib/validation.test.ts` -> `Test Files 5 passed`, `Tests 16 passed`
  - `npm --prefix frontend run build` -> `tsc && vite build`, `✓ built in 1.36s`
- Commit list:
  - none in this session
- Docs updated:
  - `docs/exec-plans/active/2026-03-23-easy-connect-node-handles.md`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/connection-line.tsx`
  - `frontend/src/features/scenario/builder/components/limit-handle.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.tsx`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/index.css`
  - `frontend/src/main.tsx`
  - `frontend/src/features/scenario/builder/components/canvas.test.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - `frontend/src/style.css` (deleted)
  - `frontend/src/App.css` (deleted)
- Follow-up candidates:
  - consider enabling edge reconnect handles later if users like the side-anchor interaction
