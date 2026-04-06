# PlayAudio Playback Mode Toggle

## Goal
- `PlayAudio` playback mode UI를 더 단순한 toggle 계약으로 바꾸고 `loop`일 때 timeout input을 숨긴다.

## Workspace
- Branch: feat/v2-play-audio-playback-mode-toggle
- Base: main
- Isolation: required

## Task Graph
### Task T1
- Goal: `PlayAudio` properties UI를 toggle 기반 mode contract로 바꾸고 `loop`에서 timeout input을 숨긴다.
- Depends on:
  - none
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- Read Context:
  - `docs/v2/designs/2026-04-06-v2-play-audio-playback-mode-toggle.md`
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Checks:
  - `cd frontend && npx vitest run src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Parallel-safe: no

### Task T2
- Goal: test contract와 build를 새 playback mode visibility 기준으로 재검증한다.
- Depends on:
  - T1
- Write Scope:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.test.tsx`
- Read Context:
  - `frontend/src/features/scenario/builder/components/properties/command-properties.tsx`
- Checks:
  - `cd frontend && npm run build`
  - `manual: /flow/:id에서 PlayAudio properties가 loop면 timeout input 없이 보이고, input timeout일 때만 input이 보이는지 확인`
- Parallel-safe: no
