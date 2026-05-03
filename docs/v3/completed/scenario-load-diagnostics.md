# Scenario Load Diagnostics

## Goal
- 시나리오 로드 실패 시 generic `Failed to load scenario: Error` 대신 원인 추정 메시지와 복사 가능한 진단 정보를 제공한다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-05-03-v3-scenario-load-diagnostics.md`
- `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- `frontend/src/components/ui/sonner.tsx`

## Workspace
- Branch: feat/v3-scenario-load-diagnostics
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: scenario load error를 사용자 메시지와 diagnostics payload로 정규화하는 helper와 단위 테스트를 추가한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/lib/scenario-load-error.ts`
  - `frontend/src/features/scenario/builder/lib/scenario-load-error.test.ts`
- Read Context:
  - `docs/v3/designs/2026-05-03-v3-scenario-load-diagnostics.md`
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/scenario-load-error.test.ts`
- Parallel-safe: yes

### Task T2
- Goal: scenario load catch path에서 helper를 사용해 richer toast와 `Copy diagnostics` action을 표시한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
- Read Context:
  - `frontend/src/features/scenario/builder/lib/scenario-load-error.ts`
  - `frontend/src/components/ui/sonner.tsx`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/lib/scenario-load-error.test.ts src/features/scenario/builder/hooks/use-flow-editor-controller.test.tsx`
- Parallel-safe: no

### Task T3
- Goal: 변경 범위 검증과 수동 invalid route 확인을 수행한다.
- Depends on:
  - T2
- Write Scope:
  - none - verification only
- Read Context:
  - `frontend/src/features/scenario/builder/hooks/use-flow-editor-controller.ts`
  - `frontend/src/features/scenario/builder/lib/scenario-load-error.ts`
- Checks:
  - `cd frontend && npm run build`
  - manual: invalid `/flow/:id` load failure shows a cause-oriented toast and copy diagnostics action
- Parallel-safe: no

## Notes
- Clipboard write는 best-effort로 처리하고 실패 시 짧은 fallback toast만 보여준다.
- 성공적인 scenario load, autosave, flow parsing semantics는 변경하지 않는다.
