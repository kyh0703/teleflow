---
feature: builder-node-title-pascal-case
status: plan_ready
created_at: 2026-04-13T16:05:00+09:00
---

# Builder Node Title Pascal Case

## Goal

- builder canvas에서 노드 제목이 `DISCONNECTED`처럼 전부 대문자로 보이지 않도록, 전달된 PascalCase 라벨(`Disconnected`, `MakeCall`, `DtmfReceived`)을 그대로 노출한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 공통 노드 헤더는 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`에서 렌더링된다.
  - event label 정규화는 이미 `frontend/src/features/scenario/builder/lib/event-label.ts`에서 `Disconnected` 같은 PascalCase로 맞춰 주고 있다.
  - 현재 문제는 label 생성이 아니라 node shell title 스타일의 `uppercase` 강제 적용이다.
- User brief:
  - `노드들 그릴떄도 Disconnected면 지금 다 대문자로 표현하고있는데 Pascal로 다 표기하게 바꿔줘`

## Plan Handoff
### Scope for Planning
- 공통 node shell title 스타일에서 `uppercase` 강제를 제거한다.
- 기존 compact header 레이아웃은 유지하고, title casing만 전달값 기준으로 바꾼다.
- 관련 테스트에서 uppercase 강제 기대값을 제거하고 회귀를 막는다.

### Success Criteria
- event node title이 `Disconnected`로 렌더링되고 `DISCONNECTED`로 바뀌지 않는다.
- command/start/sip instance node title도 전달된 PascalCase 또는 기존 casing 그대로 노출된다.
- node shell 관련 테스트가 uppercase 강제 없이 통과한다.

### Non-Goals
- event name alias 매핑 변경
- palette label wording 또는 backend event contract 수정
- node body 내 필드 label의 대소문자 스타일 변경

### Open Questions
- 없음. 이번 변경은 공통 title 스타일 1곳에 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow builder canvas에서 event/command/start 노드 제목이 대문자 강제 없이 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - 공통 title style: `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - title regression test: `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Likely sequential dependencies:
  - title style 수정 후 test 기대값 업데이트 순서가 가장 안전하다.
