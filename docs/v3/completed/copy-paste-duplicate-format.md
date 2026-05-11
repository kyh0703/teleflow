# Copy Paste Duplicate Format

## Goal
- Flow builder copy/paste가 paste 1회당 copied graph 한 벌만 생성하고, pasted nodes/edges가 기존 renderer/style로 일관되게 표시되게 수정한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-05-11-v3-copy-paste-duplicate-format.md
- apps/desktop/frontend/src/features/scenario/builder/hooks/use-copy-paste.ts
- apps/desktop/frontend/src/features/scenario/builder/hooks/use-key-binding.ts
- apps/desktop/frontend/src/features/scenario/builder/hooks/use-shortcut.ts
- apps/desktop/frontend/src/features/scenario/builder/components/canvas.tsx

## Workspace
- Branch: fix/v3-copy-paste-duplicate-format
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: copy/paste 중복 실행 경로와 cloned transient state 문제를 재현하는 focused tests를 추가한다.
- Depends on:
  - none
- Write Scope:
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-copy-paste.test.tsx
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-key-binding.test.tsx
  - apps/desktop/frontend/src/features/scenario/builder/components/canvas.test.tsx
- Read Context:
  - docs/v3/designs/2026-05-11-v3-copy-paste-duplicate-format.md
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-copy-paste.ts
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-key-binding.ts
  - apps/desktop/frontend/src/features/scenario/builder/components/canvas.tsx
- Checks:
  - cd apps/desktop/frontend && npm exec vitest run src/features/scenario/builder/hooks/use-copy-paste.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx src/features/scenario/builder/components/canvas.test.tsx
- Parallel-safe: no

### Task T2
- Goal: custom copy/paste와 React Flow/native shortcut handling이 동시에 paste를 실행하지 않도록 implementation을 정리하고 cloned node/edge state를 정규화한다.
- Depends on:
  - T1
- Write Scope:
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-copy-paste.ts
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-key-binding.ts
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-shortcut.ts
  - apps/desktop/frontend/src/features/scenario/builder/components/canvas.tsx
- Read Context:
  - apps/desktop/frontend/src/features/scenario/builder/store/flow-editor-context.tsx
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-select.ts
  - apps/desktop/frontend/src/features/scenario/builder/hooks/use-delete.ts
- Checks:
  - cd apps/desktop/frontend && npm exec vitest run src/features/scenario/builder/hooks/use-copy-paste.test.tsx src/features/scenario/builder/hooks/use-key-binding.test.tsx src/features/scenario/builder/components/canvas.test.tsx
- Parallel-safe: no

### Task T3
- Goal: related builder tests and build/type surface를 검증하고 implementation notes를 남긴다.
- Depends on:
  - T2
- Write Scope:
  - docs/v3/plans/copy-paste-duplicate-format.md
- Read Context:
  - apps/desktop/frontend/package.json
  - apps/desktop/frontend/src/features/scenario/builder
- Checks:
  - cd apps/desktop/frontend && npm exec vitest run src/features/scenario/builder
  - cd apps/desktop/frontend && npm run build
  - manual: Flow builder에서 multi-node copy/paste, cut/paste, repeated paste offset, edge copy가 한 벌만 생성되는지 확인
- Parallel-safe: no

## Notes
- Primary repo root에서는 이 plan 작성까지만 수행한다. 구현은 `exec-plan`이 만든 linked worktree에서만 진행한다.
