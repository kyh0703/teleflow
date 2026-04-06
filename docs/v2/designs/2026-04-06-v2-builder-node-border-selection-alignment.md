---
feature: builder-node-border-selection-alignment
status: plan_ready
created_at: 2026-04-06T10:08:00+09:00
---

# Builder Node Border Selection Alignment

## Goal

- builder node shell border가 reference 이미지의 selection/frame 인상에 더 가깝게 보이도록 outer border와 radius treatment를 조정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-06-v2-builder-node-edge-context-delete-menu.md`
  - `docs/v2/designs/2026-04-06-v2-builder-node-header-delete-removal.md`
- Existing system facts:
  - 현재 `NodeShell`은 `rounded-[18px]` outer shell과 `rounded-[14px]` inner wrapper를 사용한다.
  - 선택 상태는 `border-dashed border-slate-300`로 처리되어 XYFlow selection rectangle과 별도 카드 border가 겹쳐 보인다.
  - user reference는 완전한 pill 카드보다 selection frame과 shell border가 더 각지고 단단한 인상에 가깝다.
- User brief:
  - 지금 둥글게 만든 border가 기존 XYFlow selection 영역 인상과 조금 다르게 보인다.
  - reference 기준으로 우리 node border를 바꾸고 싶다.
  - 꼭 더 둥글게 보일 필요는 없다.

## Plan Handoff
### Scope for Planning
- `NodeShell` outer/inner radius와 border styling을 reference 방향으로 재조정한다.
- 선택 상태의 dashed/frame 인상을 shell border와 충돌하지 않게 정리한다.
- node shell 테스트 contract를 새 border treatment 기준으로 업데이트한다.

### Success Criteria
- node shell border가 현재보다 덜 과한 rounded card 인상으로 정리된다.
- selected state가 XYFlow selection rectangle과 시각적으로 덜 충돌한다.
- node shell 관련 테스트와 frontend build가 통과한다.

### Non-Goals
- node body layout 재구성
- header typography 또는 icon 리브랜딩
- edge styling 변경
- XYFlow 기본 selection rectangle 제거

### Open Questions
- 없음. 이번 범위는 node shell border/radius/selection treatment만 조정하면 단일 plan으로 닫을 수 있다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow/:id에서 node 기본/selected 상태가 reference처럼 더 단단한 frame 인상으로 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Likely sequential dependencies:
  - border/radius token을 먼저 조정한 뒤 테스트 expectation을 같은 커밋에서 맞추는 순서가 안전하다.
