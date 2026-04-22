---
feature: verify-rtp-send-capability
status: plan_ready
created_at: 2026-04-22T13:27:34+09:00
---

# Verify RTP Send Capability

## Goal

현재 main/v3 코드가 실제 RTP media packet을 송신할 수 있는지 코드 경로, 자동 테스트, 가능한 로컬 검증 기준으로 확정한다.

## Context / Inputs
- Source docs:
  - `docs/STATE.md`
  - `docs/ROADMAP.md`
  - `docs/v3/completed/ringing-command-and-alerted-event.md`
  - `docs/v3/completed/answer-nosdp-invite-with-local-sdp.md`
  - `tools/local-sip-server/README.md`
- Existing system facts:
  - `internal/engine/executor.go`의 `PlayAudio`와 `Ringing(file)` 경로는 공통 `playAudioFile()`을 통해 `dialog.Media().PlaybackCreate()`와 `pb.Play(file, "audio/wav")`를 호출한다.
  - `Ringing(file)`은 pending inbound dialog에서 `183 Session Progress + SDP`를 보낸 뒤 early media playback을 시작한다.
  - 통화 성립 후 `PlayAudio`는 저장된 active dialog의 media writer를 통해 WAV 파일을 재생한다.
  - `diago v0.28.0`의 playback 구현은 WAV/PCM을 codec frame으로 인코딩해 RTP packet writer/session에 기록한다.
  - 현재 자동 테스트는 `183 + SDP`와 playback 성공 로그를 검증하지만, Sipflow 레벨에서 실제 UDP RTP packet 수신까지 고정하는 테스트는 아직 명확하지 않다.
- User brief:
  - "우리 실제로 지금 rtp쏠수있나 한번 확인해줄래?"

## Plan Handoff
### Scope for Planning
- RTP 송신 가능 경로를 outbound established call `PlayAudio`와 inbound early media `Ringing(file)`로 나눠 확인한다.
- 현재 단위 테스트가 RTP packetization 또는 UDP write를 어디까지 보장하는지 확인하고, 부족하면 최소 regression/smoke test를 추가한다.
- 로컬 Asterisk echo/helper scenario로 사람이 재현할 수 있는 검증 절차를 확인 또는 보강한다.
- 결론을 문서 또는 완료 노트에 "가능/조건부/불가"와 근거로 남긴다.

### Success Criteria
- 현재 코드가 RTP를 보낼 수 있는 경로와 전제 조건이 명확하다.
- 적어도 하나의 자동 검증이 Sipflow executor 경로에서 audio playback이 RTP writer/session까지 도달함을 보장한다.
- `go test ./internal/engine -count=1` 또는 더 좁은 관련 테스트가 통과한다.
- 로컬 PBX/echo 기반 수동 검증 절차가 현재 코드 기준으로 실행 가능하게 정리된다.

### Non-Goals
- 신규 codec, transcoding, SRTP, RTP 수신/녹음 기능 추가.
- PBX vendor별 NAT/media interop 튜닝.
- UI의 media file picker 또는 scenario builder UX 변경.
- 외부 네트워크 환경에서의 종단간 품질 측정.

### Open Questions
- 현재 테스트 더블만으로 UDP packet 송신까지 잡을 수 있는지, 아니면 diago media session/fake UDP를 직접 구성하는 보조 테스트가 필요한지 확인이 필요하다.
- full app + local Asterisk 수동 검증을 이 작업에서 직접 실행할 수 있는지, 아니면 절차 정리까지만 둘지 환경 상태 확인이 필요하다.

### Suggested Validation
- `go test ./internal/engine -run 'TestExecuteRinging|TestExecutePlayAudio|RTP|Playback' -count=1`
- `go test ./internal/engine -count=1`
- `go test ./... -count=1`는 시간이 허용될 때 전체 회귀로 실행한다.
- manual: `tools/local-sip-server`의 echo extension `600` 또는 inbound `Ringing(file)` scenario로 RTP 송수신을 확인한다.

### Parallelization Hints
- Candidate write boundaries:
  - Backend tests: `internal/engine/executor_test.go` 또는 별도 RTP-focused test file
  - Docs/manual notes: `tools/local-sip-server/README.md` 또는 completed plan note
- Shared files to avoid touching in parallel:
  - `internal/engine/executor.go`
  - `internal/engine/executor_test.go`
- Likely sequential dependencies:
  - 먼저 코드/diago playback 경로를 확정한 뒤, 부족한 자동 검증을 추가하고 마지막에 수동 검증 절차를 정리한다.
