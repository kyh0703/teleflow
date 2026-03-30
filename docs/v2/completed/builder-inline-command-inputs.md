# Builder Inline Command Inputs

## Goal
- `BlindTransfer`와 `SendDTMF`를 `MakeCall`처럼 노드 안에서 직접 편집하도록 바꾸고, properties panel 의존성을 제거한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-03-30-v2-builder-inline-command-inputs.md`
- `docs/v2/completed/builder-makecall-inline-input.md`

## Workspace
- Branch: feat/v2-builder-inline-command-inputs
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Baseline
- Command: `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Expected: 관련 builder 테스트가 isolated worktree baseline에서 통과한다.

## Tasks
### Task 1: Expand inline command gating
- Goal: `BlindTransfer`와 `SendDTMF`를 properties panel이 아닌 인라인 편집 대상으로 분류한다.
- Files: `frontend/src/features/scenario/builder/lib/command-number.ts`, `frontend/src/features/scenario/builder/lib/command-number.test.ts`, `frontend/src/features/scenario/builder/components/properties-panel.test.tsx`
- Verification: 두 command 선택 시 properties form이 보이지 않고 기존 context-only/other command 동작은 유지된다.
- [x] Step 1

### Task 2: Render inline inputs inside command nodes
- Goal: `CommandNode`에 `BlindTransfer` number 입력과 `SendDTMF` `digits`/`intervalMs` 입력을 추가한다.
- Files: `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`, `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Verification: 인라인 입력 수정이 기존 필드 갱신 규칙과 validation-friendly 값 정규화를 유지한다.
- [x] Step 1

### Task 3: Remove obsolete properties-only paths and record evidence
- Goal: `CommandProperties`에서 더 이상 쓰지 않는 `BlindTransfer`/`SendDTMF` UI 경로를 정리하고 검증 결과를 plan에 기록한다.
- Files: `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`, `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`, `docs/v2/plans/builder-inline-command-inputs.md`
- Verification: 남은 command properties는 계속 동작하고 targeted tests/build evidence가 문서에 남는다.
- [x] Step 1

## Verification
- Required checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
- Optional checks:
  - manual `/flow` canvas smoke check for inline command editing
- Last verification summary:
  - `2026-03-30`: baseline targeted Vitest passed in isolated worktree (`4` files, `14` tests).
  - `2026-03-30`: post-change targeted Vitest passed (`4` files, `18` tests).
  - `2026-03-30`: `npm run build` passed.
  - `2026-03-30`: post-merge closeout health check passed on clean main worktree (`6` files, `28` tests).
  - `2026-03-30`: post-merge `npm run build` passed on clean main worktree.
- Evidence:
  - `cd frontend && npm install`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx`
  - `cd frontend && npm run build`
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties-panel.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/nodes/event-node.test.tsx src/features/scenario/builder/components/scenario-builder.test.tsx`
  - `cd frontend && npm run build`
- Open issues:
  - manual `/flow` canvas smoke check은 아직 하지 않았다.
- Ready for finish: yes

## Notes
- `BlindTransfer`는 기존 number-first normalization을 그대로 재사용해야 한다.
- `SendDTMF`는 properties panel 제거 시 `intervalMs` 편집 경로가 사라지지 않도록 노드 본문에 함께 배치한다.
- `2026-03-30`: PR `#14`가 `main`에 merge된 뒤 closeout을 진행했다.
- `2026-03-30`: local feature worktree와 branch(`feat/v2-builder-inline-command-inputs`)를 정리했다.
