# Incoming Caller Filter Option Copy

## Goal
- `Incoming` 노드의 `Caller Filter` dropdown option copy를 `Any` / `Specific`으로 단순화하고, 기존 `matchMode` 계약과 inline editor 동작은 그대로 유지한 채 프론트 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-17-v3-incoming-caller-filter-option-copy.md`
- `docs/v3/designs/2026-04-10-v3-incoming-caller-filter-mode.md`

## Workspace
- Branch: feat/v3-incoming-caller-filter-option-copy
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: `Incoming` node caller filter select option text를 `Any` / `Specific`으로 바꾸고, option copy와 기존 caller-number field gating이 유지되는지 frontend test로 검증한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.test.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-17-v3-incoming-caller-filter-option-copy.md`
  - `docs/v3/designs/2026-04-10-v3-incoming-caller-filter-mode.md`
  - `frontend/src/features/scenario/builder/components/nodes/event-node.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/nodes/event-node.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow 에서 Incoming node Caller Filter dropdown option이 Any / Specific으로 보이고 Specific 선택 시 Caller Number input이 유지되는지 확인`
- Parallel-safe: no

## Notes
- 사용자 가시 copy만 변경한다. persisted `matchMode` 값과 validation/runtime 의미는 건드리지 않는다.
