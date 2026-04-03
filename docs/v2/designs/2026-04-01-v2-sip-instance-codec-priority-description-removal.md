---
feature: sip-instance-codec-priority-description-removal
status: plan_ready
created_at: 2026-04-01T15:05:00+09:00
---

# SIP Instance Codec Priority Description Removal

## Goal

- SIP Instance 노드 프로퍼티의 코덱 우선순위 섹션에서 제목과 의미가 겹치는 보조 설명을 제거해 UI를 더 간결하게 만든다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`의 코덱 우선순위 섹션은 이미 `코덱 우선순위` 제목을 보여준다.
  - 같은 섹션 안에 `Preferred Codecs` 라벨과 `Drag to reorder priority.` 설명이 추가로 렌더링되어 의미가 중복된다.
  - 실제 사용자 조작 UI는 `CodecListItem` 목록이며, 이 목록은 유지돼야 한다.
- User brief:
  - SIP Instance 노드 프로퍼티 밑의 description을 지우고 싶다.
  - `코덱 우선순위`라는 문구가 이미 있어서 아래 보조 내용은 불필요하다.

## Plan Handoff
### Scope for Planning
- SIP Instance properties 컴포넌트에서 코덱 우선순위 섹션의 중복 라벨과 설명 문구를 제거한다.
- 필요하면 섹션 spacing만 최소 범위로 정리하되 codec 재정렬 UI와 동작은 유지한다.
- 렌더 결과를 고정하는 컴포넌트 테스트를 추가하거나 갱신한다.

### Success Criteria
- 코덱 우선순위 섹션에서 `코덱 우선순위` 제목만 남고 `Preferred Codecs`, `Drag to reorder priority.` 문구는 보이지 않는다.
- codec 목록은 기존처럼 렌더링되고 순서 변경 동작 코드는 유지된다.
- 관련 프론트엔드 테스트가 통과한다.

### Non-Goals
- 코덱 목록의 드래그 앤 드롭 동작 변경
- 섹션 제목 문구 변경
- 다른 프로퍼티 섹션 레이아웃 리팩터링

### Open Questions
- 없음. 요청 범위와 코드 위치가 명확하다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/sip-instance-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - 없음. 단일 컴포넌트 범위다.
- Likely sequential dependencies:
  - 컴포넌트 마크업 변경 후 테스트 기대값을 맞춘다.
