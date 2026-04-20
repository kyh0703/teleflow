---
feature: address-ip-validation
status: plan_ready
created_at: 2026-04-17T21:20:00+09:00
---

# Address IP Validation

## Goal

- `Settings > SIP`의 PBX `Address` 입력이 유효한 IPv4 형식만 받도록 하고, 잘못된 값은 즉시 inline error로 드러낸다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - SIP 설정 테이블은 `frontend/src/features/settings/components/settings-panel.tsx`가 렌더링한다.
  - PBX 설정 모델은 `frontend/src/features/settings/store/app-settings-store.ts`의 `PbxInstanceSettings.host` string에 저장된다.
  - 현재 Address 입력은 자유 텍스트이며 placeholder는 `sip.example.com`이다.
  - 공용 input 스타일은 `aria-invalid`를 지원하므로 validation state를 같은 패턴으로 노출할 수 있다.
  - backend는 PBX host에 hostname도 처리할 수 있지만, 이번 요청은 Settings 화면의 Address에 IP validation을 추가하는 UI 계약 변경이다.
- User brief:
  - `Address IP Validation`을 추가해 달라.
  - SIP 설정 화면의 Address 필드에서 잘못된 IP를 막고 싶다.

## Plan Handoff
### Scope for Planning
- SIP 설정 Address 입력에 IPv4 validation helper를 추가한다.
- invalid state일 때 입력에 error styling과 짧은 validation message를 표시한다.
- placeholder/copy를 IP 입력 기준으로 정리하고 관련 테스트를 갱신한다.

### Success Criteria
- 빈 값 또는 유효한 IPv4(`127.0.0.1` 등)는 에러 없이 입력된다.
- `999.999.0.1`, `abc`, `127.0.0` 같은 invalid 값은 즉시 invalid state와 에러 메시지를 표시한다.
- invalid state는 해당 row의 Address 입력에만 국한되며 다른 필드 편집은 계속 가능하다.
- SIP settings 테스트가 새 validation contract를 검증한다.

### Non-Goals
- backend의 PBX host 파싱 규칙이나 SIP routing 동작은 바꾸지 않는다.
- Port, Expires, Name validation은 이번 범위에 포함하지 않는다.
- Start node나 scenario builder의 SIP 설정 참조 UI는 바꾸지 않는다.

### Open Questions
- 없음. 이번 작업은 Settings SIP Address 입력의 frontend validation slice로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/settings/components/settings-panel.test.tsx`
- `cd frontend && npm run build`
- `manual: /settings/sip에서 Address에 invalid IPv4 입력 시 inline error와 red outline이 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/settings/components/settings-panel.tsx`
  - `frontend/src/features/settings/components/settings-panel.test.tsx`
  - `frontend/src/lib/i18n/messages.ts`
- Shared files to avoid touching in parallel:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/settings/components/settings-panel.tsx`
- Likely sequential dependencies:
  - validation helper와 copy shape를 먼저 고정한 뒤 UI 렌더링과 테스트 expectation을 순차 갱신하는 편이 안전하다.
