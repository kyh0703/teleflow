---
feature: flow-edit-persistence
status: plan_ready
created_at: 2026-03-29T22:55:00+09:00
---

# Flow Edit Persistence

## Goal

- node property edit를 포함한 flow 변경이 autosave debounce 전에 scenario나 route를 바꿔도 유실되지 않게 만든다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - flow editor는 dirty 상태를 기준으로 `saveNow`와 autosave debounce를 이미 가지고 있다.
  - `ScenarioTree`와 `AppSidebar`는 내부 이동 전에 현재 scenario session을 reset해서 pending save를 끊을 수 있다.
  - `ScenarioTree`의 새 scenario 생성 경로는 현재 dirty 편집 세션을 저장하지 않은 채 다른 scenario로 이동할 수 있다.
- User brief:
  - 노드 프로퍼티에서 뭔가 작업을 하면 그것들이 저장되지 않는 것 같다.
  - 이 부분을 확인하고 고쳐야 한다.

## Plan Handoff
### Scope for Planning
- dirty flow session을 내부 navigation 전에 저장하는 공통 경로를 만든다.
- scenario 전환, 새 scenario 생성, settings/flow route 이동에서 dirty edit가 있으면 `saveNow`를 먼저 실행한다.
- 저장 성공 전에는 기존 scenario session을 reset하지 않거나 dirty 상태를 강제로 버리지 않는다.
- 저장 실패 시 navigation을 막고 오류를 사용자에게 알린다.
- 관련 Vitest 회귀 테스트를 추가하거나 갱신한다.

### Success Criteria
- node property를 수정한 직후 scenario를 바꿔도 변경이 저장된다.
- node property를 수정한 직후 settings로 이동해도 현재 scenario 변경이 저장된다.
- 새 scenario를 만들기 전에 현재 dirty scenario가 먼저 저장된다.
- 저장 실패 시 navigation/create가 진행되지 않는다.
- 삭제 confirm 등 기존 destructive action guard는 유지된다.

### Non-Goals
- 앱 종료나 OS 강제 종료 시점의 저장 보장
- scenario persistence schema 변경
- autosave debounce 정책 자체 조정

### Open Questions
- 없음. 내부 route/scenario 이동 경로에서 dirty state를 버리지 않는 방향으로 닫는다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/components/scenario-tree.test.tsx src/layouts/app-sidebar-guard.test.tsx src/layouts/app-sidebar.test.tsx src/layouts/flow-layout.test.tsx`
- `cd frontend && npm run build`
