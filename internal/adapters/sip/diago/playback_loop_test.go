package diago

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/emiago/diago/audio"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func playbackTestFile(t *testing.T, name string, contents []byte) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, contents, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func playbackTestPeer(t *testing.T) (*Executor, *net.UDPConn, *TestEventEmitter) {
	t.Helper()
	session, peer := rtpWithRemoteTelephoneEvent(t, 0, false)
	dialog, m := rtpDTMFTestDialog(t, session)
	dialog.DialogSIP().InviteRequest = sip.NewRequest(sip.INVITE, sip.Uri{User: "peer", Host: "127.0.0.1"})
	dialog.DialogSIP().InitWithState(sip.DialogStateConfirmed)
	events := &TestEventEmitter{}
	ex := NewExecutor(&Engine{emitter: events}, &InstanceManager{})
	ex.sessions.StoreDialog("p", defaultCallID, dialog)
	ex.sessions.setDialogMedia("p", defaultCallID, dialog, m)
	return ex, peer, events
}

func readPlaybackPacket(t *testing.T, peer *net.UDPConn, previous *rtp.Header) rtp.Packet {
	t.Helper()
	if err := peer.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var buf [1500]byte
	n, err := peer.Read(buf[:])
	if err != nil {
		t.Fatal(err)
	}
	var packet rtp.Packet
	if err := packet.Unmarshal(buf[:n]); err != nil {
		t.Fatal(err)
	}
	if len(packet.Payload) != 160 {
		t.Fatalf("expected 20ms G.711 frame, got %d samples", len(packet.Payload))
	}
	if previous.Version != 0 && (packet.SSRC != previous.SSRC || packet.SequenceNumber != previous.SequenceNumber+1 || packet.Timestamp-previous.Timestamp != 160 || packet.Marker) {
		t.Fatalf("interrupted RTP timeline: %+v -> %+v", previous, packet.Header)
	}
	*previous = packet.Header
	return packet
}

func TestPlayAudioTimedLoopOnWire(t *testing.T) {
	for _, name := range []string{"pcm", "wav", "mp3", "builtin"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			node := &GraphNode{Command: "PlayAudio", Timeout: 345 * time.Millisecond, Data: map[string]any{"playbackMode": "loop", "measureRtp": false}}
			switch name {
			case "builtin":
				node.BuiltinAudio = "hello-en"
			case "mp3":
				node.FilePath = "../../audio/testdata/mono.MP3"
			default:
				pcm := append(make([]byte, 320), 0xff, 0x7f)
				if name == "wav" {
					var wav bytes.Buffer
					if _, err := audio.WavWriteVoipPCM(&wav, pcm); err != nil {
						t.Fatal(err)
					}
					pcm = wav.Bytes()
				}
				node.FilePath = playbackTestFile(t, "tone."+name, pcm)
			}
			ex, peer, events := playbackTestPeer(t)
			ctx, stop := context.WithTimeout(t.Context(), time.Second)
			defer stop()
			start := time.Now()
			if err := ex.executeCommand(ctx, "p", node); err != nil {
				t.Fatal(err)
			}
			if elapsed := time.Since(start); elapsed < node.Timeout || elapsed > node.Timeout+150*time.Millisecond {
				t.Fatalf("played %v instead of %v", elapsed, node.Timeout)
			}
			if len(events.GetEventsByName(ports.EventRTPQuality)) != 0 {
				t.Fatal("explicit opt-out still measured RTP")
			}
			var previous rtp.Header
			for frame := range 15 {
				packet := readPlaybackPacket(t, peer, &previous)
				if packet.PayloadType != 0 {
					t.Fatalf("expected PCMU, got %d", packet.PayloadType)
				}
				if name == "pcm" || name == "wav" {
					for i, sample := range packet.Payload {
						want := byte(0xff)
						if (160*frame+i)%161 == 160 {
							want = 0x80
						}
						if sample != want {
							t.Fatalf("frame %d sample %d = %x, want %x", frame, i, sample, want)
						}
					}
				}
			}
		})
	}
}

func TestPlayAudioLoopRejectsEmptyOrIncompleteSamples(t *testing.T) {
	for _, data := range [][]byte{nil, {0x01}} {
		ex, _, _ := playbackTestPeer(t)
		node := &GraphNode{FilePath: playbackTestFile(t, "bad.pcm", data), Timeout: time.Second, Data: map[string]any{"playbackMode": "loop", "measureRtp": false}}
		ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
		err := ex.executePlayAudio(ctx, "p", node)
		cancel()
		if err == nil || errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("%d-byte PCM loop: expected audio error, got %v", len(data), err)
		}
	}
}

func TestPlayAudioLoopUntilPeerBYE(t *testing.T) {
	requireUDPNetworking(t)
	for _, mode := range []string{"until_bye", "loop", "stop", "opt-out"} {
		t.Run(mode, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
				SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMA"}},
				SipInstanceConfig{ID: "receiver", DN: "2002", Codecs: []string{"PCMA"}})
			ex.engine.executor = ex
			connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
			node := &GraphNode{ID: "repeat", CallID: "primary", FilePath: playbackTestFile(t, "short.pcm", make([]byte, 320)),
				Timeout: time.Millisecond, Data: map[string]any{"playbackMode": "until_bye"}}
			if mode == "loop" {
				node.Data["playbackMode"], node.Timeout = "loop", time.Hour
			}
			if mode == "opt-out" {
				node.Data["measureRtp"] = false
			}
			play, stop := context.WithCancel(ctx)
			defer stop()
			done := make(chan error, 1)
			session := ex.sessions.dialogMedia("receiver", "primary").RTPSession()
			go func() { done <- ex.executePlayAudio(play, "receiver", node) }()
			peer := ex.sessions.dialogMedia("caller", "primary").MediaSession()
			ticker := time.NewTicker(20 * time.Millisecond)
			defer ticker.Stop()
			for seq := uint16(1); ; seq++ {
				select {
				case err := <-done:
					t.Fatalf("playback ended before BYE or stop: %v", err)
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				case <-ticker.C:
				}
				sent, received, active, _, _ := session.RTPActivity()
				if mode == "opt-out" {
					if active || received != 0 {
						t.Fatal("opted out but still reading RTP")
					}
					if sent >= 4 {
						break
					}
				} else if sent >= 4 && received >= 4 && active {
					break
				}
				packet := earlyMediaTestPacket(8, seq, 0x01)
				if err := peer.WriteRTP(&packet); err != nil {
					t.Fatal(err)
				}
			}
			if mode == "stop" {
				stop()
				if err := <-done; !errors.Is(err, context.Canceled) {
					t.Fatalf("manual stop: %v", err)
				}
			} else {
				if err := ex.executeRelease(ctx, "caller", node); err != nil {
					t.Fatal(err)
				}
				if err := <-done; err != nil {
					t.Fatalf("peer BYE: %v", err)
				}
				if _, ok := ex.sessions.GetDialog("receiver", "primary"); ok {
					t.Fatal("ended dialog retained after peer BYE")
				}
			}
			if _, _, active, _, _ := session.RTPActivity(); active {
				t.Fatal("loop retained the RTP socket")
			}
			finals := events.GetEventsByName(ports.EventRTPQuality)
			if mode == "opt-out" {
				if len(finals) != 0 {
					t.Fatal("opt-out emitted quality")
				}
			} else if len(finals) != 1 || finals[0].Data["rtpQuality"].(rtpquality.Sample).Received < 4 {
				t.Fatalf("want one continuous measurement: %v", finals)
			}
		})
	}
}

func TestPlayAudioLoopReinviteChangesG711(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	peer, audioPeer := newNATLoopbackSocket(t), newNATLoopbackSocket(t)
	deadline, _ := ctx.Deadline()
	if err := peer.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	ex, _ := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port,
		SipInstanceConfig{ID: "caller", DN: "100", Codecs: []string{"PCMU", "PCMA"}})
	defer ex.sessions.CloseAll()
	node := &GraphNode{Number: "200", CallID: "primary", FilePath: playbackTestFile(t, "short.pcm", make([]byte, 320)), Data: map[string]any{"playbackMode": "until_bye"}}
	if err := ex.executeMakeCall(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	answer := func(version, payload int, codec string) {
		t.Helper()
		invite, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
		sdp := fmt.Sprintf("v=0\r\no=peer 123 %d IN IP4 127.0.0.1\r\ns=call\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP %d\r\na=rtpmap:%d %s/8000\r\na=sendrecv\r\n", version, audioPeer.LocalAddr().(*net.UDPAddr).Port, payload, payload, codec)
		response := sip.NewResponseFromRequest(invite, sip.StatusOK, "OK", []byte(sdp))
		response.To().Params.Add("tag", "callee")
		response.AppendHeader(sip.NewHeader("Contact", "<sip:200@"+peer.LocalAddr().String()+">"))
		response.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		if _, err := peer.WriteToUDP([]byte(response.String()), addr); err != nil {
			t.Fatal(err)
		}
		readCorrelationWireRequest(t, peer, sip.ACK)
	}
	answer(1, 0, "PCMU")
	if err := ex.executeConnected(ctx, "caller", node, time.Second); err != nil {
		t.Fatal(err)
	}
	play, stop := context.WithCancel(ctx)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- ex.executePlayAudio(play, "caller", node) }()
	var previous rtp.Header
	first := readPlaybackPacket(t, audioPeer, &previous)
	if first.PayloadType != 0 || first.Payload[0] != 0xff {
		t.Fatal("expected PCMU silence before re-INVITE")
	}
	resumed := make(chan error, 1)
	go func() { resumed <- ex.executeRetrieve(ctx, "caller", node) }()
	answer(2, 112, "PCMA")
	if err := <-resumed; err != nil {
		t.Fatal(err)
	}
	for {
		packet := readPlaybackPacket(t, audioPeer, &previous)
		if packet.PayloadType == 112 && packet.Payload[0] == 0xd5 {
			break
		}
		if packet.PayloadType != 0 || packet.Payload[0] != 0xff || ctx.Err() != nil {
			t.Fatalf("re-INVITE: expected PCMA silence at PT 112, got %d %x", packet.PayloadType, packet.Payload[0])
		}
	}
	stop()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("manual stop after codec change: %v", err)
	}
}
