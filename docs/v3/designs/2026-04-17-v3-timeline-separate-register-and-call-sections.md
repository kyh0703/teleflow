---
feature: timeline-separate-register-and-call-sections
status: plan_ready
created_at: 2026-04-17T23:40:00+09:00
---

# Timeline Separate Register and Call Sections

## Goal

- Execution Timeline에서 REGISTER 흐름과 통화 흐름이 같은 영역에 섞여 보이지 않도록 목록과 선택 구조를 분리한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/features/execution/components/execution-timeline.tsx`는 현재 SIP trace를 `callId` 기준 단일 목록으로만 그룹핑한다.
  - REGISTER trace도 같은 `callId` 기반 group이어서 통화 카드 목록과 같은 `Calls` 영역에 섞인다.
  - 현재 detail pane은 선택된 group 하나만 보여주므로, group 분리만으로도 register/call 구분 UX를 개선할 수 있다.
- User brief:
  - Register 영역과 통화 영역이 함께 보여서 헷갈린다.
  - 영역을 나눠서 보이게 해달라.

## Plan Handoff
### Scope for Planning
- Timeline group 모델에 register/call kind를 추가한다.
- REGISTER trace group은 `Register` 섹션에, 나머지 call flow는 `Calls` 섹션에 렌더링한다.
- 관련 selection/default-selection contract와 테스트를 갱신한다.

### Success Criteria
- REGISTER trace group이 `Register` 섹션에 별도로 표시된다.
- INVITE/BYE 등 통화 흐름은 `Calls` 섹션에 유지된다.
- 섹션 분리 후에도 선택된 group detail 렌더링은 기존처럼 정상 동작한다.
- 관련 execution timeline 테스트가 통과한다.

### Non-Goals
- SIP message pairing, lane routing, 색상 규칙 자체는 재설계하지 않는다.
- Log 탭의 그룹핑 방식은 바꾸지 않는다.
- register/auth SIP semantics 자체는 바꾸지 않는다.

### Open Questions
- 없음. REGISTER request를 포함하는 pure REGISTER trace group을 register 영역으로 분류하는 규칙으로 범위가 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/execution/components/execution-timeline.test.tsx`
- `cd frontend && npm run build`
- `manual: Timeline에서 Register와 Calls 섹션이 분리되고 각각 선택 시 detail이 올바르게 바뀌는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
  - `frontend/src/features/execution/components/execution-timeline.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-timeline.tsx`
- Likely sequential dependencies:
  - group kind/section model을 먼저 고정한 뒤 UI 렌더링과 테스트를 맞추는 순서가 안전하다.
