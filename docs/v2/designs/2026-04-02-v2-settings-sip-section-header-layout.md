---
feature: settings-sip-section-header-layout
status: plan_ready
created_at: 2026-04-02T16:20:00+09:00
---

# Settings SIP Section Header Layout

## Goal

- `Settings > SIP` 화면의 최상단 제목을 `SIP Settings`로 명확히 바꾸고, SIP instance 리스트 위에 `PBX 설정` 섹션 헤더를 추가해 오른쪽의 추가 버튼과 균형 있게 보이도록 정리한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - settings SIP 화면은 상단에 `SIP`만 표시되고, 리스트 영역에는 별도 섹션 헤더 없이 추가 버튼만 오른쪽에 보인다.
  - 사용자 요청은 구조 재설계가 아니라 제목 문구와 리스트 상단 헤더 정렬에 한정된 UI 조정이다.
  - 기존 PBX row 입력 필드, 추가/삭제 동작, 저장 모델 변경은 요구되지 않았다.
- User brief:
  - settings SIP 보면 위에 최상단은 SIP Settings로 변경해주고 PBX설정이라고 헤더를 따로 나줘 추가 버튼이랑 대칭되게

## Plan Handoff
### Scope for Planning
- settings SIP 페이지 헤더를 렌더링하는 컴포넌트를 찾아 상단 타이틀 문구를 `SIP Settings`로 바꾼다.
- PBX 리스트 카드 또는 테이블 상단에 `PBX 설정` 텍스트 헤더를 추가하고, 오른쪽의 추가 버튼과 같은 행에서 대칭 정렬되도록 레이아웃을 조정한다.
- 리스트 본문 입력 UI와 버튼 동작은 유지하고, 변경 범위를 SIP settings view 관련 컴포넌트와 필요 시 해당 스타일 정의로 제한한다.

### Success Criteria
- settings SIP 화면 최상단에 `SIP Settings`가 표시된다.
- PBX 리스트 상단에 `PBX 설정` 헤더가 생기고, 추가 버튼과 좌우 균형이 맞는 한 줄 레이아웃으로 보인다.
- 기존 PBX 항목 추가/삭제 및 입력 동작은 유지된다.
- frontend 빌드가 성공한다.

### Non-Goals
- SIP settings 데이터 모델, 저장 API, validation 변경
- PBX row 필드 구성이나 컬럼 순서 변경
- settings 다른 탭의 레이아웃/문구 수정

### Open Questions
- 없음. 요청 범위가 문구와 헤더 정렬로 명확하다.

### Suggested Validation
- `cd frontend && npm run build`
- manual: settings > SIP에서 상단 제목이 `SIP Settings`로 보이는지 확인
- manual: PBX 리스트 위에 `PBX 설정` 헤더가 추가 버튼과 같은 줄에서 균형 있게 정렬되는지 확인
- manual: 기존 PBX 추가/삭제와 입력이 그대로 동작하는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - settings SIP view 컴포넌트 1개
  - 필요 시 해당 view 스타일 파일 1개
- Shared files to avoid touching in parallel:
  - settings 공통 레이아웃 컴포넌트
  - settings 탭 컨테이너 스타일
- Likely sequential dependencies:
  - 없음. 단일 UI slice라서 한 작업 단위로 바로 구현 가능하다.
