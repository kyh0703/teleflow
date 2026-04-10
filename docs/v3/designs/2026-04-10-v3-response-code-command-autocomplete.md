---
feature: response-code-command-autocomplete
status: completed
created_at: 2026-04-10T00:00:00+09:00
updated_at: 2026-04-10T16:10:00+09:00
---

# Response Code Command Autocomplete

## Goal
- move inbound failure response code entry from the builder properties panel into the command node inline editor
- rename `Respond` to `Reject` so failure responses are clearly separated from `Answer`
- keep legacy saved `Respond` nodes compatible by normalizing them to `Reject`

## Context / Inputs
- the original `Respond` feature added a dedicated inbound response command, but its `responseCode` field still lived in the properties panel
- the requested UX was a command-style inline autocomplete so typing `480` or `486` inside the node immediately exposes the matching SIP reason phrase
- follow-up product clarification narrowed the command to failure responses only, which makes `Reject` a clearer name than `Respond`

## Final Direction
- `Reject` is the canonical command name in backend and frontend contracts
- allowed response codes are failure responses `400-699`
- the node inline editor shows `code + SIP reason phrase` suggestions and stores the final value as `responseCode: number`
- legacy saved `Respond` nodes still load, validate, and execute by normalizing to `Reject`
- the properties panel no longer owns a separate response-code editor for this command

## Validation
- `go test ./internal/engine -count=1`
- `cd frontend && npx vitest run src/features/scenario/builder/lib/command-number.test.ts src/features/scenario/builder/lib/validation.test.ts src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/node-palette.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx`
- `cd frontend && npm run build`
- `manual: verify typing 480 in a Reject node shows 480 Temporarily unavailable and applies the selection immediately`

