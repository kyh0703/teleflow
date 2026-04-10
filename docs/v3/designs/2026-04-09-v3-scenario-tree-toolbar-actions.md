---
feature: scenario-tree-toolbar-actions
status: plan_ready
created_at: 2026-04-09T15:37:46+09:00
---

# Scenario Tree Toolbar Actions

## Goal

- scenario tree header를 compact icon toolbar로 유지하면서, 정렬 아이콘이 토글 버튼이 아니라 드롭다운 메뉴를 열어 정렬 기준을 명시적으로 고르게 만든다.
- 정렬 기준은 이름, 업데이트 날짜, 생성일 각각의 오름차순/내림차순을 제공하고 기본값은 현재 동작과 같은 `업데이트 날짜 최신순`으로 둔다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/completed/scenario-create-button-color.md`
- Existing system facts:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`는 header에 compact action button을 두고, scenario 목록은 component local state로 정렬할 수 있다.
  - `New Scenario` icon button과 `최근 수정 <-> 이름` 토글 버튼 slice는 이미 `main`에 반영돼 있다.
  - `frontend/src/components/ui/dropdown-menu.tsx`는 Radix 기반 dropdown/radio group primitives를 이미 제공한다.
  - `internal/scenario/repository.go`가 `ListScenarios()`를 기본적으로 `updated_at DESC`로 반환하고, frontend는 `created_at` / `updated_at` 값을 이미 받는다.
- User brief:
  - "정렬아이콘 드롭다운 메뉴로 이렇게 추가하면 좋겠어 정렬기준"
  - 첨부 UI는 sort icon trigger를 누르면 정렬 기준 목록이 열리고 현재 기준 하나를 선택하는 패턴이다.

## Plan Handoff
### Scope for Planning
- `ScenarioTree` header의 sort button을 dropdown trigger로 바꾸고, 클릭 시 정렬 기준 메뉴를 연다.
- 메뉴는 현재 기준이 명확히 보이도록 단일 선택 radio group으로 만든다.
- 이번 slice의 정렬 기준은 아래 6개로 한정한다.
  - `Name (A-Z)`
  - `Name (Z-A)`
  - `Updated (Newest)`
  - `Updated (Oldest)`
  - `Created (Newest)`
  - `Created (Oldest)`
- 기본 선택은 `Updated (Newest)`로 두고, component local state만 사용한다. persistence나 backend contract 변경은 하지 않는다.
- sort trigger의 `title`/`aria-label`은 현재 선택된 기준을 반영해도 되지만, 최소한 메뉴 접근성이 유지되어야 한다.
- `New Scenario` icon button과 row action 동작은 그대로 유지한다.
- 테스트는 dropdown open, 기준 선택, 각 기준에 따른 목록 순서를 포함해 회귀를 막는다.

### Success Criteria
- scenario tree header에 `New Scenario` icon button과 sort dropdown trigger가 compact toolbar 형태로 보인다.
- sort trigger를 클릭하면 드롭다운 메뉴가 열리고, 사용자는 6개 정렬 기준 중 하나를 선택할 수 있다.
- `Updated (Newest)`가 기본 기준이며, 선택 후 scenario 목록 순서가 즉시 반영된다.
- 정렬 기준 변경이 scenario 선택, rename, delete, run 동작을 깨지 않는다.
- `scenario-tree` targeted test와 frontend build가 통과한다.

### Non-Goals
- 정렬 기준 persistence
- backend API 또는 repository sort contract 변경
- scenario row 레이아웃이나 hover action 재디자인
- 검색, 필터링, pinned scenario 같은 추가 sidebar 기능

### Open Questions
- 없음. 이번 slice는 screenshot 패턴을 따라 단일 sort dropdown과 6개 기준만 제공한다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/scenario/components/scenario-tree.test.tsx`
- `cd frontend && npm run build`
- `manual: sort icon을 누르면 드롭다운 메뉴가 열리고 현재 선택 기준이 표시되는지 확인`
- `manual: 이름/업데이트/생성일 기준을 바꿀 때 목록 순서가 즉시 바뀌고 row action들이 그대로 동작하는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/components/scenario-tree.tsx`
  - `frontend/src/features/scenario/components/scenario-tree.test.tsx`
- Likely sequential dependencies:
  - dropdown trigger/menu contract를 먼저 고정한 뒤 test expectation을 맞추는 순서가 안전하다.
