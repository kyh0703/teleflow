---
feature: start-sip-panel-dn-pbx-copy-cleanup
status: plan_ready
created_at: 2026-04-17T20:45:00+09:00
---

# Start SIP Panel DN/PBX Copy Cleanup

## Goal

- Start SIP 속성 패널의 섹션 제목을 더 직접적인 `DN 설정`, `PBX 설정`으로 바꾸고 설명 문구를 제거한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - Start SIP 속성 패널은 `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`에서 렌더링된다.
  - 현재 copy는 `frontend/src/lib/i18n/messages.ts`의 `sipInstanceProperties`에서 관리된다.
  - 기존 `start-sip-panel-copy-simplification` 작업이 같은 패널의 copy를 다뤘지만, 현재 UI는 아직 `시작`/`참조 SIP 설정` 제목과 description을 유지하고 있다.
- User brief:
  - `시작`을 `DN 설정`으로 바꿔 달라.
  - `참조 SIP 설정`을 `PBX 설정`으로 바꿔 달라.
  - description은 필요 없으니 제거해 달라.

## Plan Handoff
### Scope for Planning
- Start SIP 속성 패널의 두 섹션 제목 copy를 요청한 용어로 바꾼다.
- 두 섹션 description 렌더링과 번역 키를 제거한다.
- 관련 frontend 테스트를 새 copy contract에 맞게 갱신한다.

### Success Criteria
- 첫 섹션 제목이 `DN 설정`으로 표시된다.
- SIP 연결 섹션 제목이 `PBX 설정`으로 표시된다.
- 두 섹션 description 문구가 더 이상 보이지 않는다.
- 관련 frontend 테스트와 빌드가 통과한다.

### Non-Goals
- Start 노드 canvas title `Start`를 바꾸지 않는다.
- 입력 필드 순서, register/auth 동작, 저장 스키마는 바꾸지 않는다.
- 다른 화면의 SIP/PBX 용어 전반을 재정의하지 않는다.

### Open Questions
- 없음. 요청 범위는 단일 패널 copy/UI 정리로 닫힌다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow Start 속성 패널에서 DN 설정/PBX 설정 제목과 description 제거 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Likely sequential dependencies:
  - 번역 키 shape를 먼저 줄인 뒤 패널 렌더링과 테스트를 순차 갱신하는 편이 안전하다.
