---
feature: builder-running-badge-removal
status: plan_ready
created_at: 2026-04-02T15:10:00+09:00
---

# Builder Running Badge Removal

## Goal

- `/flow` builder node가 실행 중일 때 이미 노란 테두리 강조가 있으므로, 중복되는 `Running` badge를 제거해 header를 더 단순하게 유지한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-31-v2-builder-unified-selection-color.md`
  - `docs/v2/designs/2026-04-01-v2-flow-run-node-status-reset.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`가 `status === 'running'`일 때 노란 ring과 `Running` badge를 함께 렌더한다.
  - 같은 컴포넌트에서 `completed`는 `Done`, `failed/error`는 `Issue` badge로 표시한다.
  - 사용자는 running 상태를 이미 노란 테두리 변화로 충분히 인식하고 있어, header badge가 정보 중복으로 보인다.
- User brief:
  - 테두리 색상이 노란색으로 바뀌니 노드에 `running` badge는 따로 안 써도 될 것 같다.

## Plan Handoff
### Scope for Planning
- `NodeShell`의 running 상태 시각 처리에서 header badge만 제거하고, 기존 노란 테두리/ring 강조는 유지한다.
- `completed`, `failed`, `error` 상태 badge 동작과 다른 header affordance는 유지한다.
- 관련 node shell 테스트를 갱신해 running 상태가 badge 없이 ring만 남는지 검증한다.

### Success Criteria
- 실행 중 node는 기존처럼 노란 테두리 또는 ring으로 강조되지만 `Running` 텍스트 badge는 렌더되지 않는다.
- `Done`, `Issue`, custom `headerBadge` 렌더링은 깨지지 않는다.
- 관련 Vitest와 frontend build가 통과한다.

### Non-Goals
- running 강조 색상 자체를 다른 색으로 바꾸는 작업
- completed/error badge 문구나 시각 체계 재설계
- builder 외 다른 화면의 실행 상태 표현 변경

### Open Questions
- 없음. 이번 slice는 running badge 제거만 다룬다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 scenario 실행 시 running node가 노란 강조만 보이고 `Running` badge는 없는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Likely sequential dependencies:
  - 없음. 구현과 테스트를 한 task로 다루는 편이 안전하다.
