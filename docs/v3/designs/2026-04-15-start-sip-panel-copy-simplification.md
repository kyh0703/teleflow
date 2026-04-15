---
feature: start-sip-panel-copy-simplification
created_at: 2026-04-15T11:20:52+09:00
---

# Start SIP Panel Copy Simplification

## Goal

Start SIP 속성 패널에서 불필요한 설명 문구를 제거하고, 섹션 제목을 더 직접적인 라벨로 단순화한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - Start SIP 속성 패널은 `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`에서 렌더링된다.
  - 현재 상단 섹션은 제목 `시작`과 설명 문구를 함께 렌더링한다.
  - SIP 연결 섹션은 제목 `참조 SIP 설정`과 설명 문구를 함께 렌더링한다.
  - 관련 copy는 `frontend/src/lib/i18n/messages.ts`의 `sipInstanceProperties`에서 가져온다.
- User brief:
  - 설명 문구는 필요 없어 보인다.
  - `시작`은 `번호설정`으로 바꾸고 싶다.
  - `참조 SIP 설정`은 `PBX 설정`으로 바꾸고 싶다.

## Plan Handoff
### Scope for Planning
- Start SIP 속성 패널에서 두 섹션의 설명 문구를 제거한다.
- 섹션 제목 copy를 요청한 용어로 바꾸고 관련 테스트를 갱신한다.

### Success Criteria
- 한국어 locale에서 첫 섹션 제목이 `번호설정`으로 렌더링된다.
- 한국어 locale에서 SIP 연결 섹션 제목이 `PBX 설정`으로 렌더링된다.
- 두 섹션 설명 문구는 더 이상 렌더링되지 않는다.
- 관련 테스트와 빌드가 통과한다.

### Non-Goals
- 패널 구조나 입력 필드 순서를 바꾸지 않는다.
- 다른 화면의 SIP/PBX 용어를 전면 재정의하지 않는다.
- backend 동작이나 저장 스키마는 건드리지 않는다.

### Open Questions
- 없음. 단일 패널 copy 정리로 범위가 닫힌다.

### Suggested Validation
- `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- `frontend/src/features/scenario/builder/components/nodes/sip-instance-node.test.tsx`
- `npm --prefix frontend run build`
- manual: Start SIP 속성 패널에서 설명 문구 제거와 새 제목 라벨 확인

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/lib/i18n/messages.ts`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
- Likely sequential dependencies:
  - 메시지 키를 정리한 뒤 패널 렌더링과 테스트를 순차 갱신하는 편이 안전하다.
