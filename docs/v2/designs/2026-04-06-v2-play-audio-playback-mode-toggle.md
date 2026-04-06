---
feature: play-audio-playback-mode-toggle
status: plan_ready
created_at: 2026-04-06T10:31:00+09:00
---

# PlayAudio Playback Mode Toggle

## Goal

- `PlayAudio` properties의 playback mode UI를 단순화하고, `loop`일 때는 불필요한 duration input을 감춘다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-04-02-v2-play-audio-playback-controls.md`
- Existing system facts:
  - 현재 `PlayAudio` properties는 `Loop` / `User Input Timeout` 2버튼 segmented UI를 쓴다.
  - 현재는 어떤 mode든 공용 `timeout` input을 보여 주고, label만 `Loop Duration` / `User Input Timeout`으로 바뀐다.
  - 현재 데이터 모델은 `playbackMode`와 공용 `timeout` 필드를 이미 갖고 있다.
  - backend executor는 현재 `playbackMode`를 실질 playback semantics로 사용하지 않으므로, 이번 범위는 UI/저장 contract 정리에 가깝다.
- User brief:
  - playback mode는 segmented button보다 toggle이 더 단순해 보인다.
  - `loop`면 `loop duration` 자체가 필요 없어 보인다.

## Plan Handoff
### Scope for Planning
- `PlayAudio` playback mode 선택 UI를 toggle 기반 affordance로 단순화한다.
- `loop`일 때는 timeout/duration input을 렌더하지 않는다.
- `input_timeout`일 때만 timeout input과 helper text를 보여 준다.
- 관련 테스트를 새 UI contract 기준으로 갱신한다.

### Success Criteria
- `PlayAudio` properties에서 mode 전환이 toggle UI로 표현된다.
- `loop` 모드에서는 duration input이 보이지 않는다.
- `user input timeout` 모드에서만 timeout input이 보이고 값 저장이 유지된다.
- 관련 테스트와 frontend build가 통과한다.

### Non-Goals
- backend `PlayAudio` 실행 semantics 변경
- file picker UI 재설계
- `timeout` 저장 필드명을 schema 레벨에서 변경

### Open Questions
- 없음. 현재 범위는 UI/visibility contract 정리로 닫을 수 있다.

### Suggested Validation
- `cd frontend && npx vitest run src/features/scenario/builder/components/properties/command-properties.test.tsx`
- `cd frontend && npm run build`
- `manual: /flow/:id에서 PlayAudio properties가 loop면 timeout input 없이 보이고, input timeout일 때만 input이 보이는지 확인`

### Parallelization Hints
- Candidate write boundaries:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Likely sequential dependencies:
  - properties UI contract를 먼저 조정한 뒤 테스트 expectation을 같은 커밋에서 맞추는 순서가 안전하다.
