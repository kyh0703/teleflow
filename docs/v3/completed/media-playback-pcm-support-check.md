# Media Playback PCM Support Check

## Goal
- TeleFlow의 PlayAudio/Ringing 미디어 재생에서 기존 WAV container PCM뿐 아니라 raw `.pcm` 파일도 선택, 검증, 재생할 수 있게 한다.

## References
- docs/STATE.md
- docs/ROADMAP.md
- docs/ARCHITECTURE.md
- docs/v3/designs/2026-04-22-v3-media-playback-pcm-support-check.md
- README.md
- internal/binding/media_binding.go
- internal/engine/executor.go
- github.com/emiago/diago@v0.28.0/playback.go

## Workspace
- Branch: feat/v3-media-playback-pcm-support-check
- Base: main
- Isolation: required
- Created by: exec-plan via git-worktree

## Task Graph
### Task T1
- Goal: WAV/raw PCM 파일을 같은 binding 경로에서 검증하고 선택할 수 있게 한다.
- Depends on:
  - none
- Write Scope:
  - internal/binding/media_binding.go
  - internal/binding/media_binding_test.go
- Read Context:
  - internal/binding/media_binding.go
  - docs/v3/designs/2026-04-22-v3-media-playback-pcm-support-check.md
- Checks:
  - go test ./internal/binding -run 'TestValidateWAVFormat|TestValidateAudioFormat' -count=1
- Parallel-safe: no

### Task T2
- Goal: executor가 `.pcm` 파일을 diago `audio/pcm` 재생 경로로 보내도록 MIME dispatch를 추가한다.
- Depends on:
  - none
- Write Scope:
  - internal/engine/executor.go
  - internal/engine/executor_test.go
- Read Context:
  - docs/v3/designs/2026-04-22-v3-media-playback-pcm-support-check.md
  - internal/engine/executor.go
  - github.com/emiago/diago@v0.28.0/playback.go
- Checks:
  - go test ./internal/engine -run 'TestPlaybackMimeType|TestExecutePlayAudio' -count=1
- Parallel-safe: yes

### Task T3
- Goal: UI copy와 README의 WAV-only 표현을 WAV/raw PCM 지원 범위로 갱신한다.
- Depends on:
  - T1
  - T2
- Write Scope:
  - README.md
  - frontend/src/features/scenario/builder/components/properties/play-audio-properties.tsx
  - frontend/src/features/scenario/builder/components/nodes/command-node.tsx
  - frontend/src/features/scenario/builder/types/scenario.ts
  - internal/engine/graph.go
- Read Context:
  - internal/binding/media_binding.go
  - internal/engine/executor.go
- Checks:
  - cd frontend && ./node_modules/.bin/vitest run src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx
  - manual: README 문구가 WAV container PCM과 raw PCM 계약을 명확히 구분한다.
- Parallel-safe: no

## Notes
- 확인 결과 기존 executor는 `pb.Play(file, "audio/wav")`로 고정되어 있었다.
- diago `AudioPlayback.Play(reader, "audio/pcm")` 경로는 존재하므로 `.pcm` 확장자 기반으로 MIME만 분기하면 raw PCM 재생 경로를 사용할 수 있다.
- raw PCM 계약은 8kHz mono signed 16-bit little-endian, 20ms frame = 320 bytes로 제한한다.
