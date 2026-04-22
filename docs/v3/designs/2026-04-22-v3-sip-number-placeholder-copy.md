---
feature: sip-number-placeholder-copy
status: plan_ready
created_at: 2026-04-22T15:46:42+09:00
---

# SIP Number Placeholder Copy

## Goal

Start/SIP Instance properties의 Number 입력 placeholder가 `4300` 숫자 예시로 보여 실제 값이 입력된 것처럼 보이는 혼동을 줄인다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - user screenshot
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`의 Number input은 `placeholder="4300"`을 사용한다.
  - 실제 값은 `data.dn` 또는 non-default `data.label`에서 온다.
  - 스크린샷에서 placeholder 숫자가 input value처럼 보여 사용자가 입력 여부를 혼동할 수 있다.
- User brief:
  - "placeholder가 4300으로 되있으니깐 자꾸 입력된것처럼 보이니깐 다른걸로 바꿔야될것 같아 적당한걸로 추천해줘"

## Plan Handoff
### Scope for Planning
- Number input placeholder를 숫자 예시가 아닌 안내 문구로 바꾼다.
- 추천/적용 문구는 현재 영문 UI copy와 맞춘 `Enter SIP number`로 한다.
- placeholder가 실제 입력값처럼 보이지 않는지 테스트로 고정한다.

### Success Criteria
- Number input이 비어 있을 때 placeholder가 `4300`이 아니다.
- Number input placeholder가 `Enter SIP number`로 보인다.
- 기존 dn/label value 계산과 register/auth 동작은 변하지 않는다.

### Non-Goals
- Number label, Register label, 인증 UI, layout spacing은 변경하지 않는다.
- DN validation이나 scenario schema는 변경하지 않는다.
- 전체 i18n copy 구조는 건드리지 않는다.

### Open Questions
- 없음. placeholder는 숫자 예시를 피하고 현재 화면의 영어 라벨과 맞추는 것으로 결정한다.

### Suggested Validation
- `cd frontend && ./node_modules/.bin/vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- `cd frontend && npm run build`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - i18n provider/message files
- Likely sequential dependencies:
  - Copy change first, then focused component test update.
