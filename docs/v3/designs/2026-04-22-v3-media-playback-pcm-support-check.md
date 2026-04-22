---
feature: media-playback-pcm-support-check
status: plan_ready
created_at: 2026-04-22T13:58:23+09:00
---

# Media Playback PCM Support Check

## Goal

현재 TeleFlow 미디어 재생이 WAV 파일만 지원하는지 확인한 뒤, diago가 이미 제공하는 `audio/pcm` 재생 경로를 앱의 PlayAudio/Ringing 파일 선택과 executor에 연결해 raw PCM 파일도 허용한다.

## Context / Inputs
- Source docs:
  - `README.md`
  - `docs/ARCHITECTURE.md`
  - `docs/v3/completed/verify-rtp-send-capability.md`
- Existing system facts:
  - `internal/engine/executor.go`의 `PlayAudio`와 `Ringing(file)` 경로는 공통 `playAudioFile()`을 호출하고, 여기서 `pb.Play(file, "audio/wav")`로 MIME을 고정한다.
  - `internal/binding/media_binding.go`는 `SelectWAVFile()`만 제공하며 Wails 파일 선택 필터도 `*.wav` 하나다.
  - `ValidateWAVFile()` / `validateWAVFormat()`은 WAV 헤더를 열어 8kHz, mono, PCM 포맷을 검증한다.
  - 프론트엔드 `PlayAudio`와 inline `Ringing` 파일 선택 UI는 모두 `SelectWAVFile` binding을 사용한다.
  - 기존 앱의 공식 지원 범위는 "WAV container 안의 8kHz mono PCM"이었다. header 없는 raw `.pcm` 파일은 UI 선택과 backend playback MIME 경로가 모두 열려 있지 않았다.
  - 의존성 `github.com/emiago/diago@v0.28.0`의 `AudioPlayback.Play(reader, mimeType)`는 `"audio/pcm"` 분기를 갖고 있어 raw PCM 스트림 재생 자체는 라이브러리 레벨에서 가능하다.
  - diago `PlayFile(filename)`은 `.wav` 확장자만 허용하지만 TeleFlow는 `PlayFile`이 아니라 `Play(reader, "audio/wav")`를 직접 호출한다.
- User brief:
  - "우리 미디어 재생할때 wav파일만 지원돼? PCM은 지원안되는지 확인해줄래?"

## Plan Handoff
### Scope for Planning
- `.wav`와 `.pcm` 파일을 같은 파일 선택 경로에서 허용한다.
- WAV는 기존처럼 WAV 헤더로 8kHz mono PCM을 검증한다.
- raw `.pcm`은 8kHz mono signed 16-bit little-endian PCM으로 계약하고, 파일 크기가 20ms 프레임 단위인 320바이트 배수인지 검증한다.
- executor는 `.pcm` 파일을 `pb.Play(file, "audio/pcm")`로 호출하고, 그 외 기존 경로는 `audio/wav` 동작을 유지한다.
- README와 UI copy에서 WAV-only 표현을 WAV/raw PCM 지원으로 갱신한다.

### Success Criteria
- 파일 선택 dialog가 `.wav`와 `.pcm`을 모두 노출한다.
- raw `.pcm` 파일은 `validateAudioFormat()`에서 통과하고, 빈 파일 또는 320바이트 단위가 아닌 파일은 실패한다.
- `playAudioFile()`은 `.pcm` 확장자에 `audio/pcm` MIME을 전달한다.
- 기존 유효 WAV / 잘못된 WAV 검증 테스트가 계속 통과한다.

### Non-Goals
- Wails binding method rename이나 generated binding churn은 만들지 않는다. 기존 `SelectWAVFile` / `ValidateWAVFile` 이름은 호환성 때문에 유지하되 의미를 넓힌다.
- PCMU/PCMA RTP codec 선택 로직은 변경하지 않는다.
- raw PCM 파일 내부의 실제 샘플레이트/채널 자동 검출은 하지 않는다. headerless 파일 특성상 앱 계약으로 제한한다.

### Open Questions
- 사용자가 확장자 없는 raw PCM 파일도 써야 한다면 별도 입력 모드가 필요하다. 이번 범위는 `.pcm` 확장자 기반 자동 판별이다.

### Suggested Validation
- `go test ./internal/binding -run 'TestValidateWAVFormat|TestValidateAudioFormat' -count=1`
- `go test ./internal/engine -run 'TestPlaybackMimeType|TestExecutePlayAudio' -count=1`
- `cd frontend && ./node_modules/.bin/vitest run src/features/scenario/builder/components/nodes/command-node.test.tsx src/features/scenario/builder/components/properties/command-properties.test.tsx`

### Parallelization Hints
- Candidate write boundaries:
  - `README.md`
  - `internal/binding/media_binding_test.go`
  - `internal/binding/media_binding.go`
  - `internal/engine/executor.go`
  - `frontend/src/features/scenario/builder/components/...`
- Shared files to avoid touching in parallel:
  - Wails generated binding files unless method signatures are intentionally changed
- Likely sequential dependencies:
  - binding validation과 executor MIME dispatch를 먼저 확정한 뒤 UI/docs copy를 맞춘다.
