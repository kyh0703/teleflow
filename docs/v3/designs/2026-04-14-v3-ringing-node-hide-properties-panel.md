---
feature: ringing-node-hide-properties-panel
status: plan_ready
created_at: 2026-04-14T18:55:00+09:00
---

# Ringing Node Hide Properties Panel

## Goal

- builder에서 `Ringing` command를 선택해도 오른쪽 node properties panel이 열리지 않게 만들어, Ringing 설정은 node inline UI만으로 처리되도록 단순화한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`의 `commandHasPropertiesPanel('Ringing')`는 현재 `true`라서 Ringing node를 선택하면 오른쪽 properties sidebar가 열린다.
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`는 이미 Ringing node 내부에 early media file picker inline UI를 렌더링한다.
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`는 Ringing에 대해 assignment-only properties를 렌더링하고, 관련 테스트도 그 동작을 전제로 하고 있다.
  - `ScenarioBuilder`와 `PropertiesPanel`은 `nodeHasPropertiesPanel` 결과를 그대로 따라 오른쪽 sidebar 노출 여부를 결정한다.
- User brief:
  - `Ringing Node에 오른쪽 노드프로퍼티 창은 없어도돼 지워버려`

## Plan Handoff
### Scope for Planning
- Ringing command를 properties-panel 대상에서 제외해 선택 시 오른쪽 sidebar가 열리지 않도록 한다.
- 직접 `CommandProperties`가 호출돼도 Ringing은 별도 form을 렌더링하지 않도록 보호 경로를 맞춘다.
- 관련 unit/render tests를 갱신해 Ringing node의 no-properties-panel 계약을 고정한다.

### Success Criteria
- Ringing node 선택 시 오른쪽 properties sidebar가 나타나지 않는다.
- Ringing node의 early media 설정은 기존처럼 node inline UI에서만 다룬다.
- `commandHasPropertiesPanel` / `nodeHasPropertiesPanel` 테스트가 Ringing no-panel 동작을 검증한다.
- 관련 frontend 테스트와 build가 통과한다.

### Non-Goals
- Ringing node의 inline early media UI 리디자인
- 다른 command의 properties panel 정책 변경
- SIP assignment 모델이나 backend command schema 변경
- left sidebar나 canvas layout 전반 재설계

### Open Questions
- 없음. Ringing은 이미 inline editor를 가지고 있으므로 properties-panel eligibility만 조정하면 된다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- `cd frontend && npm run build`
- `manual: builder에서 Ringing node를 선택했을 때 오른쪽 properties panel이 열리지 않고 node inline early media UI만 유지되는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/lib/command-number.test.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- Likely sequential dependencies:
  - properties-panel eligibility contract를 먼저 바꾼 뒤, guard component와 테스트 expectation을 그 계약에 맞춰 정리하는 순서가 가장 안전하다.
