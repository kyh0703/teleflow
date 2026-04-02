# PlayAudio Playback Controls

## Goal
- `PlayAudio` properties panel에서 SIP assignment 안내를 제거하고 playback mode + duration control을 추가해 저장 가능한 UI로 만든다.

## References
- `docs/STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/v2/designs/2026-04-02-v2-play-audio-playback-controls.md`
- `docs/v2/designs/2026-03-30-v2-builder-inline-command-inputs.md`

## Workspace
- Branch: feat/v2-play-audio-playback-controls
- Base: main
- Isolation: required
- Created by: planning scoped feature handoff

## Task Graph
### Task T1
- Goal: `PlayAudio` command data shape, properties form, node detail UI를 playback mode + duration 기준으로 갱신한다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/types/scenario.ts`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
  - `frontend/src/features/scenario/builder/components/nodes/command-node.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/lib/instance-assignment.ts`
  - `frontend/src/features/scenario/builder/components/properties-panel.tsx`
  - `docs/v2/designs/2026-04-02-v2-play-audio-playback-controls.md`
- Checks:
  - `cd frontend && npm exec vitest run src/features/scenario/builder/components/properties/command-properties.test.tsx src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/properties-panel.test.tsx`
  - `cd frontend && npm run build`
  - `manual: /flow/:id 에서 PlayAudio properties UI가 loop / user input timeout 전환과 duration 입력을 자연스럽게 보여 주는지 확인`
- Parallel-safe: no

## Notes
- runtime 의미 변경 없이 UI/data 저장 경로 정리로 닫는다.
- duration 값은 기존 `timeout` 필드를 재사용해 저장하고, 새 분기 의미는 `playbackMode`로 구분한다.
