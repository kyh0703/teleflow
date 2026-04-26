# Ringing Node Hide Properties Panel

## Goal
- Ringing command를 오른쪽 properties sidebar 대상에서 제외해 builder 상호작용을 inline editor 하나로 단순화하고, 그 계약을 테스트로 고정한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-14-v3-ringing-node-hide-properties-panel.md`

## Workspace
- Branch: feat/v3-ringing-node-hide-properties-panel
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: Ringing command를 properties-panel 대상에서 제외하고, 직접 properties renderer가 호출돼도 빈 상태로 빠지게 해 sidebar visibility contract를 단순화한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- Read Context:
  - `docs/v3/designs/2026-04-14-v3-ringing-node-hide-properties-panel.md`
  - `frontend/src/features/scenario/builder/components/scenario-builder.tsx`
  - `frontend/src/features/scenario/builder/components/properties-panel.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: 테스트를 Ringing no-properties-panel 계약에 맞게 갱신하고 build 회귀를 확인한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/command-number.test.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
  - `manual: builder에서 Ringing node를 선택했을 때 오른쪽 properties panel이 열리지 않고 node inline early media UI만 유지되는지 확인`
- Parallel-safe: no

## Notes
- `command-node.tsx`의 inline early media picker는 이미 존재하므로 이번 slice에서는 유지한다.
- Ringing 전용 assignment form은 UI에서 더 이상 접근 경로가 없으므로 properties component도 같은 계약으로 맞춘다.
