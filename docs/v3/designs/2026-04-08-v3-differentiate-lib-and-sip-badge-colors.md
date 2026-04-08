---
feature: differentiate-lib-and-sip-badge-colors
status: plan_ready
created_at: 2026-04-08T17:19:39+09:00
---

# Differentiate LIB And SIP Badge Colors

## Goal

- footer execution log에서 `LIB` badge와 `SIP` badge가 서로 다른 색으로 보여, 라이브러리 내부 로그와 SIP trace 로그를 한눈에 구분할 수 있게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/designs/2026-04-08-v3-footer-sip-log-label-and-format.md`
- Existing system facts:
  - `frontend/src/features/execution/components/execution-log.tsx`의 `sourceBadgeStyles`는 현재 `library`와 `sip` 모두 `bg-orange-500/15 text-orange-700`를 사용한다.
  - 같은 컴포넌트의 `sourceBadgeLabels`는 이미 `LIB`와 `SIP`를 분리해 렌더링한다.
  - `frontend/src/features/execution/components/execution-log.test.tsx`에는 SIP badge 텍스트와 compact SIP formatting을 검증하는 테스트가 있다.
  - 사용자 스크린샷 기준으로 `LIB`, `SIP` badge가 같은 계열 색으로 보여 시각적 구분이 약하다.
- User brief:
  - `LIB`, `SIP` Badge 색깔좀 다르게 표현해줘

## Plan Handoff
### Scope for Planning
- execution log source badge style mapping에서 `library`와 `sip`가 서로 다른 색상 클래스를 사용하도록 조정한다.
- 렌더 테스트를 보강해 `LIB`와 `SIP` badge가 각각 기대한 label과 다른 스타일 클래스로 고정되도록 만든다.
- 다른 source badge(`ACTION`, `BACKEND`)와 SIP message formatting 로직은 건드리지 않는다.

### Success Criteria
- execution log에서 `LIB`와 `SIP` badge가 서로 다른 색상으로 렌더링된다.
- badge 텍스트는 기존과 동일하게 `LIB`, `SIP`를 유지한다.
- SIP row formatting, instance badge, non-SIP row 렌더링은 기존 동작을 유지한다.
- 관련 frontend test와 build가 통과한다.

### Non-Goals
- SIP source 분류 계약이나 backend event payload 변경
- footer execution log message 포맷 재설계
- execution timeline 색상 체계 변경
- 다른 badge의 색상 리디자인

### Open Questions
- 없음. 이 기능은 execution log badge color mapping만 다루는 단일 frontend slice로 닫는다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/execution/components/execution-log.test.tsx`
- `cd frontend && npm run build`
- `manual: scenario 실행 후 footer execution log에서 LIB badge와 SIP badge가 서로 다른 색으로 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-log.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/execution/components/execution-log.tsx`
  - `frontend/src/features/execution/components/execution-log.test.tsx`
- Likely sequential dependencies:
  - badge style mapping을 정한 뒤 렌더 테스트 expectation을 맞추는 순서가 가장 단순하다.
