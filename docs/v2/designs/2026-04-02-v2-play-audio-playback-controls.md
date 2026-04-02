---
feature: play-audio-playback-controls
status: plan_ready
created_at: 2026-04-02T22:25:00+09:00
---

# PlayAudio Playback Controls

## Goal

- `PlayAudio` properties panel에서 불필요한 SIP assignment 안내를 제거하고, 재생 방식을 `loop`와 `user input timeout`으로 구분하는 playback control UI를 추가한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v2/designs/2026-03-30-v2-builder-inline-command-inputs.md`
- Existing system facts:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`는 `MakeCall`을 제외한 모든 properties-backed command에 `Assigned SIP Number` 안내를 렌더링한다.
  - `PlayAudio`는 현재 파일 선택 UI만 있고, playback mode를 표현하는 전용 field가 없다.
  - `frontend/src/features/scenario/builder/types/scenario.ts`의 command data는 공용 `timeout` 필드를 이미 갖고 있어 `PlayAudio` duration 입력 저장에 재사용할 수 있다.
  - backend executor는 현재 `PlayAudio`에서 `filePath`만 실제 실행 의미로 사용하고, 새 playback mode 필드는 무시해도 scenario parsing 자체는 깨지지 않는다.
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`는 command detail row로 `timeout`을 이미 노출할 수 있다.
- User brief:
  - `PlayAudio` 노드 프로퍼티에 보이는 SIP Instance 연결 안내는 지워야 한다.
  - 재생 시간 설정이 아래에 따로 있어야 하고, loop인지 user input timeout인지 나눠지는 형태가 좋다.

## Plan Handoff
### Scope for Planning
- `PlayAudio` command properties에서 `Assigned SIP Number` 안내 블록을 렌더링하지 않는다.
- `PlayAudio` 전용 playback mode control을 추가해 `loop`와 `user input_timeout` 두 상태 중 하나를 저장한다.
- mode에 따라 하단 duration input label을 달리 보여 주고, 값은 기존 `timeout` 필드에 저장한다.
- 관련 node detail / properties tests를 갱신해 새 UI와 저장 경로를 검증한다.

### Success Criteria
- `PlayAudio` properties panel에서 더 이상 SIP assignment 안내 문구가 보이지 않는다.
- `PlayAudio` properties panel에 `loop`와 `user input timeout`을 고를 수 있는 playback mode UI가 보인다.
- mode를 바꾸면 하단 duration input의 label/placeholder가 해당 의미에 맞게 바뀌고 값이 `timeout` 필드에 반영된다.
- 관련 Vitest와 `frontend` build가 통과한다.

### Non-Goals
- `PlayAudio` backend executor의 실제 playback semantics 변경
- 다른 command properties UI 구조 변경
- scenario runtime에서 user input 대기 로직을 새로 추가하는 작업

### Open Questions
- 없음. 이번 slice에서는 UI/data 저장 경로만 정리하고 runtime 의미 변경은 뒤로 미룬다.

### Suggested Validation
- `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/properties-panel.test.tsx`
- `cd frontend && npm run build`
- manual: `/flow/:id`에서 `PlayAudio` node 선택 시 playback mode 전환과 duration 입력 반영이 자연스러운지 확인

### Parallelization Hints
- Candidate write boundaries:
  - properties UI: `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - command data / node summary: `frontend/src/features/scenario/builder/types/scenario.ts`, `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
  - tests: `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`, `frontend/src/features/scenario/builder/components/nodes/command-node.test.tsx`
- Shared files to avoid touching in parallel:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
- Likely sequential dependencies:
  - `playbackMode` field shape와 fallback 값을 먼저 정한 뒤 properties UI와 node detail/test를 맞춘다.
