---
feature: builder-node-header-divider
status: plan_ready
created_at: 2026-04-01T22:28:00+09:00
---

# Builder Node Header Divider

## Goal

- scenario builder 노드의 title 영역을 더 작고 분리된 header strip로 바꿔 카드 정보 위계를 더 깔끔하게 만든다.
- header 우측 action affordance에 작은 휴지통 아이콘 인상을 추가해 삭제 가능성을 더 직관적으로 보여 준다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-29-v2-builder-node-meta-removal.md`
  - `docs/v2/designs/2026-03-31-v2-builder-node-icon-accent.md`
  - `docs/v2/designs/2026-03-31-v2-builder-unified-selection-color.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`가 title, icon, status badge, summary, body divider를 공통으로 렌더한다.
  - 현재 title은 icon 옆 본문 상단에 놓여 있어 reference 이미지처럼 별도 header strip 인상이 약하다.
  - `lucide-react`의 `Trash2` 아이콘은 프로젝트 내 다른 화면에서 이미 사용 중이다.
  - builder delete 동작은 keyboard shortcut 중심이고 node card header에는 별도 삭제 affordance가 없다.
- User brief:
  - 노드 타이틀을 reference 이미지처럼 작은 상단 영역과 구분선으로 나누고 싶다.
  - 우측 휴지통 아이콘 모양도 괜찮아 보여서 적용하고 싶다.

## Plan Handoff

### Scope for Planning

- 공통 `NodeShell` header를 reference처럼 얇은 top strip + 본문 영역 구조로 재배치한다.
- title typography를 더 작고 조밀하게 줄이고, header/body 사이 divider를 분명하게 둔다.
- 우측 header action 위치에 작은 `Trash2` icon affordance를 추가하되, 기존 status/header badge와 충돌하지 않게 정리한다.
- 기존 node tone, selection, connection handle, summary/body 정보 구조는 유지한다.
- 실제 삭제 interaction은 이번 slice에서 최소한 visual affordance 또는 button shell까지만 다루고, 위험한 삭제 behavior 확장은 피한다.

### Success Criteria

- node title이 현재보다 더 작은 상단 header strip에 들어가고 divider로 본문과 분리된다.
- header 우측에 reference 이미지와 비슷한 작은 휴지통 아이콘 affordance가 보인다.
- 기존 node summary, status badge, handle, selection/connection affordance가 깨지지 않는다.
- 관련 node-shell 테스트와 frontend build가 통과한다.

### Non-Goals

- node delete confirmation flow 추가
- keyboard delete shortcut 정책 변경
- node body 정보 재설계
- properties panel/toolbar 동작 변경

### Open Questions

- 없음. 이번 범위는 공통 node shell visual update 단일 slice로 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 command/event/sip node header가 더 작은 strip + divider 구조로 보이고 우측 휴지통 아이콘이 과하지 않게 보이는지 확인

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
  - node snapshot consumers if needed: `command-node.test.tsx`, `event-node.test.tsx`, `sip-instance-node.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Likely sequential dependencies:
  - header strip 레이아웃 조정 후 tone/selection/connection 테스트 expectation을 같은 흐름에서 갱신한다.
