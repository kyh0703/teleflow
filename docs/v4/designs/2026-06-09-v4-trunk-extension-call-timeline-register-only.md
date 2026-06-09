---
feature: trunk-extension-call-timeline-register-only
status: plan_ready
created_at: 2026-06-09
---

# Trunk Extension Call Timeline Register Only

## Goal

Fix the execution timeline so a trunk -> extension call run shows the call SIP flow, not only the REGISTER exchange.

## Context / Inputs

### Reproduction

- Run a scenario described by the user as trunk -> extension / ext -> ext.
- The backend/action log shows the run completes normally:
  - REGISTER succeeds for DN 1001.
  - MakeCall to 1001 sends INVITE via PBX.
  - Incoming event receives INVITE on 1001.
  - Ringing sends 180 Ringing.
  - Answer sends 200 OK and caller sends ACK.
  - Release sends BYE and the caller receives BYE / sends 200 OK.
- Timeline screenshot shows only a REGISTER card and a `1001 -> PBX 200 OK` arrow.

### Expected vs Actual

- Expected: timeline should include the call stream for the scenario run, including INVITE, 100 Trying/180 Ringing/200 OK/ACK, BYE, and related node/action state for the call path.
- Actual: timeline appears register-only even though the backend log contains the call SIP and action events.

### Suspected Cause

- Timeline grouping/filtering may be selecting the REGISTER stream as the visible current stream and hiding call streams.
- SIP event payloads for trunk/extension call messages may be missing the logical `callId`, `scenarioId`, `nodeId`, `instanceId`, or stream metadata needed by the frontend timeline grouping.
- Recent typed domain boundary changes should be checked for any loss of legacy payload fields that the timeline UI still expects indirectly.

### Regression Risk

- Timeline ordering and grouping are sensitive because previous v3 work separated register and call sections.
- Fixes should avoid merging REGISTER and CALL streams into one ambiguous row.
- Raw execution log should remain unchanged except where missing event metadata is required for timeline rendering.

## Plan Handoff

### Scope for Planning

- Inspect execution event emission and Wails/frontend timeline grouping for SIP/action events.
- Identify why call SIP messages in the log do not produce visible call timeline items.
- Preserve register timeline behavior while surfacing call streams for trunk -> extension runs.
- Add focused regression coverage for timeline/event payload grouping where feasible.

### Success Criteria

- A trunk -> extension scenario with successful call flow displays call SIP events in the timeline.
- REGISTER remains visible as register activity but does not suppress the call stream.
- The event payload contains enough stable metadata for frontend grouping without relying on deprecated domain fields.
- Existing execution, SIP, and timeline tests pass.

### Non-Goals

- Do not change SIP call execution semantics.
- Do not redesign the timeline UI layout beyond the minimum needed to show the missing call stream.
- Do not reintroduce domain legacy field population as the primary data source.

### Suggested Validation

- `rtk go test ./internal/adapters/sip/diago`
- `rtk go test ./internal/adapters/execution/... ./internal/app/execution/...`
- Relevant frontend timeline tests if present.
- Manual run of the reported trunk -> extension scenario and confirm timeline shows call SIP flow.

### Parallelization Hints

- Backend event metadata inspection can be done independently from frontend timeline filtering inspection.
- Test fixture updates should wait until the broken grouping/filtering path is identified.
