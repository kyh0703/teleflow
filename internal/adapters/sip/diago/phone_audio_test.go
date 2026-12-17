package diago

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"strings"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
	"teleflow/internal/pkg/eventhandler"
)

func TestPhoneAudioRequiresConnectedCall(t *testing.T) {
	engine := NewEngine(nil)
	if err := engine.PhoneMicrophone("caller", "missing", true, true); err == nil {
		t.Fatal("enabled devices without a call")
	}
	if err := engine.PhonePCM("caller", "missing", base64.StdEncoding.EncodeToString(make([]byte, 320))); err == nil {
		t.Fatal("accepted microphone audio without a call")
	}
}

func TestPhoneAudioG711Wire(t *testing.T) {
	requireUDPNetworking(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	t.Setenv("AppData", home)
	for _, tc := range []struct {
		codec string
		peak  int16
	}{{"PCMU", 32124}, {"PCMA", 32256}} {
		t.Run(tc.codec, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
				SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{tc.codec}},
				SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{tc.codec}})
			e := ex.engine
			e.executor = ex
			connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
			caller := ex.sessions.dialogMedia("caller", "primary")
			receiver := ex.sessions.dialogMedia("receiver", "primary")
			recording, err := startCallRecording(receiver)
			if err != nil {
				t.Fatal(err)
			}
			defer func() {
				if recording != nil {
					_, _ = recording.finish()
				}
			}()
			stopCaller := ex.startPhoneAudio(ctx, "caller", "primary")
			defer stopCaller()
			stopReceiver := ex.startPhoneAudio(ctx, "receiver", "primary")
			defer stopReceiver()
			wireID, ok := ex.sessions.GetSIPCallID("caller", "primary")
			if !ok || wireID == "" {
				t.Fatal("missing call ID")
			}
			if err := e.PhoneMicrophone("caller", "previous", true, true); err == nil {
				t.Fatal("stale user approval enabled a new call")
			}
			pcm := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{0xff, 0x7f, 0, 0x80}, 80))
			if err := e.PhonePCM("caller", wireID, pcm); err == nil {
				t.Fatal("accepted microphone audio before opt-in")
			}
			if err := e.PhoneMicrophone("caller", wireID, true, false); err != nil {
				t.Fatal(err)
			}
			if err := e.PhonePCM("caller", "previous", pcm); err == nil {
				t.Fatal("audio crossed call boundaries")
			}
			for _, invalid := range []string{"", "AAAA", strings.Repeat("!", 428), strings.Repeat("A", 428), strings.Repeat("A", 1024)} {
				if err := e.PhonePCM("caller", wireID, invalid); err == nil {
					t.Fatalf("accepted invalid frame of length %d", len(invalid))
				}
			}
			send := func() {
				t.Helper()
				if err := e.PhonePCM("caller", wireID, pcm); err != nil {
					t.Fatal(err)
				}
			}
			waitFor := func(condition func() bool) {
				t.Helper()
				tick := time.NewTicker(time.Millisecond)
				defer tick.Stop()
				for !condition() {
					select {
					case <-ctx.Done():
						t.Fatal(ctx.Err())
					case <-tick.C:
					}
				}
			}
			waitForReader := func() {
				t.Helper()
				waitFor(func() bool {
					_, _, active, _, _ := receiver.RTPSession().RTPActivity()
					return active
				})
			}
			waitForReader()
			send()
			waitFor(func() bool {
				_, rx, active, _, _ := receiver.RTPSession().RTPActivity()
				return rx == 1 && active
			})
			if len(events.GetEventsByName("scenario:phone-audio")) != 0 {
				t.Fatal("exported received audio with speaker disabled")
			}
			if err := e.PhoneMicrophone("receiver", wireID, false, true); err != nil {
				t.Fatal(err)
			}
			checkAudio := func(count int) {
				t.Helper()
				send()
				waitFor(func() bool { return len(events.GetEventsByName("scenario:phone-audio")) >= count })
				data := events.GetEventsByName("scenario:phone-audio")[count-1].Data
				if data["sipCallId"] != wireID {
					t.Fatal("speaker frame is not scoped to this call")
				}
				encoded, _ := data["pcm"].(string)
				decoded, err := base64.StdEncoding.DecodeString(encoded)
				if err != nil || data["instanceId"] != "receiver" || len(decoded) != 320 || int16(binary.LittleEndian.Uint16(decoded)) != tc.peak || int16(binary.LittleEndian.Uint16(decoded[2:])) != -tc.peak {
					t.Fatalf("unexpected received audio: instance=%v, decoded=%x, err=%v", data["instanceId"], decoded[:min(4, len(decoded))], err)
				}
			}
			checkAudio(1)
			resume := ex.pausePhoneMicrophone("caller")
			send()
			resume()
			node := &GraphNode{CallID: "primary"}
			if err := ex.executeHold(ctx, "caller", node); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeWaitSIPEvent(ctx, "receiver", node, eventhandler.SIPEventHeld, time.Second); err != nil {
				t.Fatal(err)
			}
			send()
			if tx, _, _, _, _ := caller.RTPSession().RTPActivity(); tx != 2 {
				t.Fatalf("sent %d frames including muted, paused or held microphone", tx)
			}
			if err := ex.executeRetrieve(ctx, "caller", node); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeWaitSIPEvent(ctx, "receiver", node, eventhandler.SIPEventRetrieved, time.Second); err != nil {
				t.Fatal(err)
			}
			waitForReader()
			checkAudio(2)
			for _, id := range []string{"caller", "receiver"} {
				if err := e.PhoneMicrophone(id, wireID, true, true); err != nil {
					t.Fatal(err)
				}
			}
			waitFor(func() bool {
				_, _, active, _, _ := caller.RTPSession().RTPActivity()
				return active
			})
			if err := e.PhonePCM("receiver", wireID, pcm); err != nil {
				t.Fatal(err)
			}
			waitFor(func() bool { return len(events.GetEventsByName("scenario:phone-audio")) >= 3 })
			if events.GetEventsByName("scenario:phone-audio")[2].Data["instanceId"] != "caller" {
				t.Fatal("microphone echoed back to the sender instead of playing on the other line")
			}
			if err := e.PhoneMicrophone("caller", wireID, false, false); err != nil {
				t.Fatal(err)
			}
			if err := e.PhonePCM("caller", wireID, pcm); err == nil {
				t.Fatal("accepted microphone after mute")
			}
			stopReceiver()
			if err := e.PhoneMicrophone("receiver", wireID, true, true); err == nil {
				t.Fatal("accepted device enable after synchronous stop")
			}
			quality := events.GetEventsByName(ports.EventRTPQuality)
			if len(quality) != 1 || quality[0].Data["rtpQuality"].(rtpquality.Sample).Received != 3 {
				t.Fatalf("missing RTP monitoring: %+v", quality)
			}
			path, err := recording.finish()
			recording = nil
			if err != nil {
				t.Fatal(err)
			}
			wav := readRecordingPCM(t, path)
			var rx, tx bool
			for len(wav) >= 4 {
				rx = rx || int16(binary.LittleEndian.Uint16(wav)) == tc.peak
				tx = tx || int16(binary.LittleEndian.Uint16(wav[2:])) == tc.peak
				wav = wav[4:]
			}
			if !rx || !tx {
				t.Fatalf("missing microphone samples in stereo recording: rx=%v tx=%v", rx, tx)
			}
			cancel()
			stopCaller()
		})
	}
}
