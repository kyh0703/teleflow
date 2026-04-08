# Add SIP Respond Command

## Goal
- `INCOMING` 이후 pending inbound dialog에 SIP provisional/final response code를 보낼 수 있는 `Respond` command를 backend/frontend 전체 계약으로 추가하고, regression test와 문서까지 맞춘다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-08-v3-add-sip-respond-command.md`

## Workspace
- Branch: feat/v3-add-sip-respond-command
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: backend scenario contract와 executor에 `Respond` command를 추가하고 inbound response semantics를 regression test로 고정한다.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/types.go`
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
  - `internal/engine/graph_test.go`
  - `internal/engine/types_test.go`
  - `internal/binding/engine_binding.go`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-add-sip-respond-command.md`
  - `internal/engine/executor.go`
  - `internal/engine/graph.go`
- Checks:
  - go test ./internal/engine ./internal/binding -count=1
- Parallel-safe: yes

### Task T2
- Goal: frontend scenario builder가 `Respond` command를 생성, 편집, 검증, backend-contract 비교까지 일관되게 다루도록 확장한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/*.tsx`
  - `frontend/src/features/scenario/builder/**/*.test.ts*`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-add-sip-respond-command.md`
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
- Checks:
  - cd frontend && npx vitest run src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx
- Parallel-safe: yes

### Task T3
- Goal: command contract 문서와 targeted end-to-end verification을 마무리해 새 `Respond` flow를 사용자/개발자 문서에 반영한다.
- Depends on:
  - T1
  - T2
- Write Scope:
  - `README.md`
  - `docs/ARCHITECTURE.md`
- Read Context:
  - `docs/v3/designs/2026-04-08-v3-add-sip-respond-command.md`
  - `README.md`
  - `docs/ARCHITECTURE.md`
- Checks:
  - go test ./internal/engine ./internal/binding -count=1
  - cd frontend && npx vitest run src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/properties/command-properties.test.tsx
  - manual: INCOMING -> Respond(180) -> Answer
  - manual: INCOMING -> Respond(486)
- Parallel-safe: no

## Notes
- outbound early `CANCEL` 제어는 현재 `MakeCall` runtime shape 밖이라 이번 plan 범위에서 제외한다.
