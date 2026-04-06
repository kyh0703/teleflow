# Builder Command Property Split

## Goal
- command node properties UI를 프로퍼티별 컴포넌트로 분리하면서 기존 동작을 유지하고, `command-properties.test.tsx`의 `aria-checked` 타입 오류를 제거한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-06-v2-builder-command-property-split.md`

## Workspace
- Branch: feat/v2-builder-command-property-split
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: command properties의 공통/개별 UI를 분리된 컴포넌트 구조로 재구성하고 관련 테스트 타입 오류를 수정한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/*.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/properties-panel.tsx`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - `cd frontend && npm run build`
- Parallel-safe: no

## Notes
- 루트 workspace에서는 docs handoff만 유지하고, 실제 코드 변경은 linked worktree에서만 진행한다.
