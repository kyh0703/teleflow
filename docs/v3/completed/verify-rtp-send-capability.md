# Verify RTP Send Capability

## Goal
- 현재 코드가 RTP media packet을 실제 송신할 수 있는지 코드 경로와 자동 테스트로 확정한다.

## Result
- 가능하다. 현재 송신 가능한 경로는 established dialog의 `PlayAudio`와 pending inbound dialog의 `Ringing(file)` early media다.
- 두 경로 모두 `internal/engine/executor.go`의 `playAudioFile()`을 통해 `dialog.Media().PlaybackCreate()`와 `pb.Play(file, "audio/wav")`를 호출한다.
- diago `PlaybackCreate()`는 media setup이 있을 때 audio writer를 RTP packet writer/session에 연결하고, `pb.Play()`는 WAV를 codec payload로 인코딩해 RTP packet으로 write한다.
- 새 regression test `TestExecuteRingingEarlyMediaWritesRTPPackets`가 loopback UDP RTP listener를 세우고 `Ringing(file)` 실행 후 RTP v2 packet 수신까지 검증한다.

## Scope Notes
- RTP 송신은 media setup이 완료된 dialog에서만 가능하다. media setup이 없으면 diago `PlaybackCreate()`가 `no media setup` 계열 오류를 낸다.
- `Ringing(file)`은 remote SDP가 있는 pending inbound dialog에서 `183 Session Progress + SDP`를 보낸 뒤 early media RTP를 송신한다.
- `PlayAudio`는 통화 성립 후 active dialog가 있어야 WAV RTP 송신이 가능하다.
- 파일은 현재 diago playback 요구사항에 맞는 WAV여야 하며, negotiated codec과 sample rate/channel 조건이 맞아야 한다.

## Files Changed
- `internal/engine/executor_test.go`
- `tools/local-sip-server/README.md`
- `docs/v3/designs/2026-04-22-v3-verify-rtp-send-capability.md`
- `docs/v3/completed/verify-rtp-send-capability.md`

## Verification
- `go test ./internal/engine -run 'TestExecuteRinging|TestExecutePlayAudio|RTP|Playback' -count=1`
  - 6 passed
- `go test ./internal/engine -count=1`
  - 217 passed

## Manual Check
- `tools/local-sip-server`의 extension `600`은 `Echo()`로 RTP 왕복과 codec negotiation을 확인하는 기본 경로다.
- 송신 확인은 `MakeCall(number=600)` 연결 후 `PlayAudio(filePath=<8kHz mono WAV>)`를 실행하거나, inbound scenario에서 `INCOMING -> Ringing(filePath=<8kHz mono WAV>)`로 `183 + SDP` 이후 RTP capture를 확인한다.
