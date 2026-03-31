---
feature: global-scrollbar-thinning
status: plan_ready
created_at: 2026-03-31T15:05:00+09:00
---

# Global Scrollbar Thinning

## Goal

- 앱 전반에서 두껍게 보이는 기본 스크롤바를 더 얇고 덜 눈에 띄는 모양으로 조정한다.

## Context / Inputs

- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - 전역 스타일 진입점은 `frontend/src/index.css`다.
  - 현재 프로젝트에는 스크롤바 전용 전역 스타일이 없다.
  - 여러 화면이 `overflow-auto` 또는 `overflow-y-auto`로 기본 브라우저 스크롤바를 그대로 사용한다.
- User brief:
  - 화면에 보이는 스크롤바가 너무 두껍기 때문에 안 보이게 하거나 얇은 모양으로 바꾸고 싶다.

## Plan Handoff

### Scope for Planning

- `frontend/src/index.css`에 전역 스크롤바 스타일을 추가해 주요 화면의 기본 스크롤바를 얇게 통일한다.
- Firefox와 WebKit 계열에서 모두 적용되는 최소 CSS만 사용한다.
- 기존 레이아웃이나 개별 컴포넌트 구조는 건드리지 않는다.

### Success Criteria

- 스크롤 가능한 주요 화면에서 기본 스크롤바보다 더 얇은 스크롤바가 표시된다.
- thumb와 track 대비가 줄어들어 시각적 존재감이 낮아진다.
- 기존 스크롤 동작과 레이아웃에는 변화가 없다.
- `frontend` build가 통과한다.

### Non-Goals

- 스크롤바를 완전히 숨기는 동작
- 특정 화면별로 서로 다른 스크롤바 테마 적용
- 스크롤 컨테이너 구조 변경

### Open Questions

- 없음. 우선순위는 전역 thin 스타일 적용이며, 완전 숨김은 별도 요청으로 분리한다.

### Suggested Validation

- `cd frontend && npm run build`

### Parallelization Hints

- Candidate write boundaries:
  - `frontend/src/index.css`
- Shared files to avoid touching in parallel:
  - `frontend/src/index.css`
- Likely sequential dependencies:
  - 전역 CSS 변경 후 build 검증
