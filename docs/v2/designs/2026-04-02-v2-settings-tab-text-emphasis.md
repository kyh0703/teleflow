---
feature: settings-tab-text-emphasis
status: plan_ready
created_at: 2026-04-02T16:05:00+09:00
---

# Settings Tab Text Emphasis

## Goal

- settings 탭 목록에서 각 항목 왼쪽 아이콘을 제거하고, 텍스트만 더 또렷하게 보이도록 기존보다 두껍게 조정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
- Existing system facts:
  - settings 화면은 탭 목록에서 아이콘과 라벨을 함께 렌더링하고 있다.
  - 사용자 요청은 `General`, `SIP`, `Media`처럼 보이는 settings 탭 목록에 한정되어 있다.
  - 변경 범위는 탭 리스트의 시각 표현이며, 라우팅이나 탭 전환 동작 변경은 요구되지 않았다.
- User brief:
  - settings 탭에 보이는 아이콘을 없애고 글씨만 조금 더 두껍게 바꿔 달라.

## Plan Handoff
### Scope for Planning
- settings 탭 목록을 렌더링하는 컴포넌트를 찾아 아이콘 렌더링을 제거한다.
- 탭 라벨 typography를 기존보다 약간 두껍게 조정하되, active/inactive 상태 구분은 유지한다.
- 탭 상호작용, 라우팅, 다른 settings 화면 레이아웃은 건드리지 않는다.

### Success Criteria
- settings 탭 목록에서 각 항목의 아이콘이 렌더링되지 않는다.
- 각 탭 라벨은 기존보다 두껍게 보이며 active/inactive 상태 차이는 유지된다.
- settings 페이지가 정상 빌드되고 탭 전환 동작에 회귀가 없다.

### Non-Goals
- settings 탭 순서, 문구, 라우트 구조 변경
- settings 페이지 전체 spacing, 색상 체계, hover 애니메이션 재설계
- 다른 사이드바나 네비게이션 컴포넌트의 아이콘 제거

### Open Questions
- 없음. 요청 범위는 settings 탭 목록의 아이콘 제거와 텍스트 weight 조정으로 충분히 닫혀 있다.

### Suggested Validation
- `cd frontend && npm run build`
- manual: settings 화면에서 `General`, `SIP`, `Media` 탭이 아이콘 없이 렌더링되고, 라벨이 기존보다 두껍게 보이는지 확인
- manual: 각 탭 클릭 시 기존과 동일하게 전환되는지 확인

### Parallelization Hints
- Candidate write boundaries:
  - settings 탭 목록 컴포넌트 1개
  - 필요 시 해당 컴포넌트 스타일 정의 파일 1개
- Shared files to avoid touching in parallel:
  - settings 탭 데이터를 정의하는 shared constants/module
- Likely sequential dependencies:
  - 없음. 구현 위치를 찾은 뒤 단일 slice로 바로 수정 가능하다.
