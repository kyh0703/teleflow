---
feature: footer-sip-log-label-and-format
status: plan_ready
created_at: 2026-04-08T15:04:55+09:00
---

# Footer SIP Log Label And Format

## Goal

- footer execution log에서 SIP trace row를 generic `LIB` badge로 보이지 않게 하고, SIP row 전용 source/문구 포맷으로 정리해서 `REGISTER` 같은 signaling 흐름을 한눈에 읽을 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-06-v3-execution-log-readable-labels.md`
  - `docs/v3/designs/2026-04-08-v3-track-register-messages-in-execution-log.md`
- Existing system facts:
  - footer execution log는 `frontend/src/features/execution/components/execution-log.tsx`에서 `source` badge, instance badge, node badge, raw `message`, `sipMessage` detail suffix를 조합해 렌더링한다.
  - 현재 traced SIP row는 backend `emitTracedSIPMessage()`가 `source = "library"`와 `message = "SIP sent REGISTER"` 같은 문구를 넣고, frontend가 추가로 `-> REGISTER call=...` suffix를 붙여서 중복되고 장황하게 보인다.
  - execution store source enum은 현재 `action | backend | library`만 지원한다.
  - timeline은 `sipMessages` 컬렉션과 `sipMessage` payload를 사용하지만, user brief는 footer log readability 개선에 집중되어 있다.
- User brief:
  - footer log에서 `LIB` 대신 `SIP`로 따로 구분하고 싶다.
  - SIP row는 `[4603] [Send] REGISTER -> call={callID}` 같은 짧고 읽기 쉬운 형태가 더 낫다.

## Plan Handoff
### Scope for Planning
- SIP trace/action-log payload가 footer에서 별도 `SIP` source로 분류될 수 있게 backend/frontend contract를 최소 범위로 정리한다.
- footer execution log에서 `sipMessage`가 있는 row 전용 렌더 포맷을 도입해 `[Send]`/`[Recv]`, request/response label, `call={callID}` 표현을 한 줄로 정리한다.
- 기존 generic node badge나 raw `"SIP sent ..."` message와 충돌하는 중복 텍스트는 SIP row에서만 축소하거나 우회한다.
- 관련 unit test를 추가/수정해 source badge와 SIP row formatting 계약을 고정한다.

### Success Criteria
- footer execution log에서 traced SIP row는 `LIB`가 아니라 `SIP` badge로 보인다.
- SIP request row는 `[instance-label] [Send] REGISTER -> call={callID}`에 준하는 짧은 포맷으로 보이고, 기존 `"SIP sent REGISTER"`/`"-> REGISTER"` 중복이 남지 않는다.
- SIP response row도 같은 규칙으로 `[Recv] 401 Unauthorized <- call={callID}`처럼 direction과 status line을 읽기 쉽게 표시한다.
- non-SIP action/backend row와 timeline 동작은 회귀 없이 유지된다.
- 관련 frontend tests와 build, 필요 시 backend tests가 통과한다.

### Non-Goals
- execution timeline 전체 레이아웃이나 PBX lane 규칙 재설계
- SIP engine 동작, REGISTER signaling, call routing 자체 변경
- footer log의 일반 action/backend row 포맷 전면 개편
- source 체계를 analytics/저장 포맷 수준으로 재정의하는 대형 리팩터

### Open Questions
- 없음. 이 slice는 footer rendering readability와 source badge 구분만 다루고, backend source 값은 필요한 최소 범위에서만 조정한다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/components/execution-log.test.tsx src/features/execution/store/execution-store.test.ts`
- `cd frontend && npm run build`
- `go test ./internal/engine -count=1`
- `manual: /flow/:id footer execution log에서 SIP trace row가 SIP badge와 새 포맷으로 보이고 non-SIP row는 기존과 동일한지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `internal/engine/engine.go`
  - `frontend/src/features/execution/types/execution.ts`
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
  - related execution log/store tests
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/store/execution-store.ts`
  - `frontend/src/features/execution/components/execution-log.tsx`
- Likely sequential dependencies:
  - source contract (`library` vs `sip`)을 먼저 고정한 뒤 footer rendering/test expectation을 맞추는 순서가 안전하다.
