---
feature: builder-node-delete-x-icon
status: plan_ready
created_at: 2026-04-02T22:38:00+09:00
---

# Builder Node Delete X Icon

## Goal

- scenario builder 노드 헤더의 삭제 affordance를 `Trash2`에서 더 가벼운 `X` 아이콘으로 바꿔 header 인상을 덜 무겁게 만든다.
- 버튼 위치, hover/delete 동작, 접근성 라벨은 유지해 시각만 정리한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v2/designs/2026-04-01-v2-builder-node-header-divider.md`
- Existing system facts:
  - 현재 공용 `NodeShell` header action은 `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`에서 `Trash2` 아이콘을 렌더한다.
  - delete 버튼은 `aria-label="Delete node"`와 `title="Delete"`를 사용하며, 선택된 node에서만 활성화된다.
  - `node-shell.test.tsx`는 현재 delete 버튼의 존재, enabled/disabled 상태, title 정도만 검증하고 있어 아이콘 교체 회귀는 아직 직접 잠그지 않는다.
- User brief:
  - 노드 헤더의 휴지통 아이콘 대신 `X`가 더 깔끔해 보인다.
  - 휴지통을 빼고 X 표시로 바꾸고 싶다.

## Plan Handoff

### Scope for Planning

- 공용 `NodeShell` delete action 아이콘을 `Trash2`에서 `X`로 교체한다.
- delete 의미는 그대로 유지하므로 button title/aria-label/click behavior는 유지한다.
- 관련 테스트에 icon class expectation을 추가해 `X` affordance를 고정한다.

### Success Criteria

- builder node header 우측 delete action이 `Trash2` 대신 `X` 아이콘으로 보인다.
- delete 버튼의 위치, 활성 조건, hover style, click behavior는 그대로 유지된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals

- delete 버튼 위치 변경
- delete semantics를 close/clear로 재정의
- delete confirmation flow 추가

### Open Questions

- 없음. 이번 범위는 icon affordance만 바꾸는 시각 조정으로 닫는다.

### Suggested Validation

- `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/nodes/node-shell.tsx`
- Likely sequential dependencies:
  - icon import/render 교체 후 테스트 expectation을 같은 커밋에서 맞추는 순서가 가장 안전하다.
