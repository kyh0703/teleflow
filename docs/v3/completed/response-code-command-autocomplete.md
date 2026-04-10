# Response Code Command Autocomplete

## Goal
- move inbound failure response code entry from the builder properties panel into the command node inline editor
- rename `Respond` to `Reject` so failure responses are clearly separated from `Answer`
- keep legacy saved `Respond` nodes compatible by normalizing them to `Reject`

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v3/designs/2026-04-10-v3-response-code-command-autocomplete.md`
- `docs/v3/completed/add-sip-respond-command.md`

## Workspace
- Branch: feat/v3-response-code-command-autocomplete
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: rename the backend inbound response contract from `Respond` to `Reject`, preserve legacy alias compatibility, and limit execution to failure response codes.
- Depends on:
  - none
- Write Scope:
  - `internal/engine/types.go`
  - `internal/engine/graph.go`
  - `internal/engine/executor.go`
  - `internal/engine/types_test.go`
  - `internal/engine/graph_test.go`
  - `internal/engine/executor_test.go`
- Checks:
  - `go test ./internal/engine -count=1`
- Parallel-safe: no

### Task T2
- Goal: expose `Reject` in the builder palette and node UI, move response-code entry into inline autocomplete, keep legacy `Respond` nodes readable, and align validation plus regression tests.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/lib/command-number.ts`
  - `frontend/src/features/scenario/builder/lib/validation.ts`
  - `frontend/src/features/scenario/builder/components/node-palette.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/number-combobox.tsx`
  - `frontend/src/features/scenario/builder/**/*.test.ts*`
- Checks:
  - `cd frontend && npx vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx`
  - `cd frontend && npm run build`
  - `manual: verify typing 480 in a Reject node shows 480 Temporarily unavailable and applies the selection immediately`
- Parallel-safe: no

## Notes
- legacy saved `Respond` scenarios still parse, validate, and execute by normalizing to `Reject`
- manual builder verification was not run during this finishing step
