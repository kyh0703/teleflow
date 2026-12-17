package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/compiler"
)

func builtinAudioNode(t *testing.T, command, voice string) *GraphNode {
	t.Helper()
	flow := `{"nodes":[{"id":"p","type":"phone","data":{"dn":"100"}},{"id":"audio","type":"command","data":{"command":"` + command + `","builtinAudio":"` + voice + `"}}],"edges":[{"source":"p","target":"audio"}]}`
	graph, err := compiler.ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	return graph.Nodes["audio"]
}

func requireAudioRTP(t *testing.T, peer *net.UDPConn) {
	t.Helper()
	if err := peer.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var buf [1500]byte
	for range 30 {
		n, err := peer.Read(buf[:])
		if err != nil {
			t.Fatal(err)
		}
		var packet rtp.Packet
		if err := packet.Unmarshal(buf[:n]); err != nil {
			t.Fatal(err)
		}
		if packet.PayloadType != 0 || len(packet.Payload) != 160 {
			t.Fatalf("expected 20 ms PCMU, got PT %d, %d bytes", packet.PayloadType, len(packet.Payload))
		}
		for _, sample := range packet.Payload {
			if sample&0x7f < 0x50 {
				return
			}
		}
	}
	t.Fatal("no audible samples in the first 600 ms")
}

func TestMP3PlayRTP(t *testing.T) {
	for _, file := range []string{"stereo.mp3", "mono.MP3"} {
		t.Run(file, func(t *testing.T) {
			t.Parallel()
			session, peer := rtpWithRemoteTelephoneEvent(t, 0, false)
			dialog, m := rtpDTMFTestDialog(t, session)
			ex := NewExecutor(&Engine{emitter: &TestEventEmitter{}}, &InstanceManager{})
			ex.sessions.StoreDialog("p", defaultCallID, dialog)
			ex.sessions.setDialogMedia("p", defaultCallID, dialog, m)
			node := &GraphNode{Command: "PlayAudio", FilePath: "../../audio/testdata/" + file}
			if err := ex.executeCommand(t.Context(), "p", node); err != nil {
				t.Fatal(err)
			}
			requireAudioRTP(t, peer)
		})
	}
}

func TestBuiltinAudioPlayRTP(t *testing.T) {
	for _, voice := range []string{"hello-ko", "count-ko", "hello-en"} {
		t.Run(voice, func(t *testing.T) {
			t.Parallel()
			node := builtinAudioNode(t, "PlayAudio", voice)
			session, peer := rtpWithRemoteTelephoneEvent(t, 0, false)
			dialog, m := rtpDTMFTestDialog(t, session)
			ex := NewExecutor(&Engine{emitter: &TestEventEmitter{}}, &InstanceManager{})
			ex.sessions.StoreDialog("p", defaultCallID, dialog)
			ex.sessions.setDialogMedia("p", defaultCallID, dialog, m)
			if err := ex.executeCommand(t.Context(), "p", node); err != nil {
				t.Fatal(err)
			}
			requireAudioRTP(t, peer)
		})
	}
}

func TestBuiltinAudioRingingRTP(t *testing.T) {
	t.Parallel()
	checkRingingAudio(t, builtinAudioNode(t, "Ringing", "hello-en"))
}

func TestMP3RingingRTP(t *testing.T) {
	t.Parallel()
	checkRingingAudio(t, &GraphNode{Command: "Ringing", FilePath: "../../audio/testdata/stereo.mp3"})
}

func checkRingingAudio(t *testing.T, node *GraphNode) {
	t.Helper()
	peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer peer.Close()
	sdp := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\n", peer.LocalAddr().(*net.UDPAddr).Port)
	dialog, tx := newTestInboundServerDialog(t, "200", "100", "voice-ring", []byte(sdp))
	defer dialog.Close()
	ex, _ := newTestExecutor(t)
	ex.im.instances["p"] = &ManagedInstance{Config: SipInstanceConfig{ID: "p", DN: "100", Codecs: []string{"PCMU"}}}
	ex.sessions.StoreDialog("p", defaultCallID, dialog)
	if err := ex.executeCommand(t.Context(), "p", node); err != nil {
		t.Fatal(err)
	}
	responses := tx.Result()
	if len(responses) == 0 || responses[len(responses)-1].StatusCode != sip.StatusSessionInProgress || len(responses[len(responses)-1].Body()) == 0 {
		t.Fatalf("expected 183 with SDP, got %v", responses)
	}
	requireAudioRTP(t, peer)
}

func TestBuiltinAudioCancelDuringPlayback(t *testing.T) {
	t.Parallel()
	checkCanceledPlayback(t, builtinAudioNode(t, "PlayAudio", "count-ko"))
}

func TestMP3CancelDuringPlayback(t *testing.T) {
	t.Parallel()
	checkCanceledPlayback(t, &GraphNode{Command: "PlayAudio", FilePath: "../../audio/testdata/stereo.mp3"})
}

func checkCanceledPlayback(t *testing.T, node *GraphNode) {
	t.Helper()
	session, peer := rtpWithRemoteTelephoneEvent(t, 0, false)
	dialog, m := rtpDTMFTestDialog(t, session)
	ex := NewExecutor(&Engine{emitter: &TestEventEmitter{}}, &InstanceManager{})
	ex.sessions.StoreDialog("p", defaultCallID, dialog)
	ex.sessions.setDialogMedia("p", defaultCallID, dialog, m)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- ex.executeCommand(ctx, "p", node) }()
	requireAudioRTP(t, peer)
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("playback cancellation: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("cancel did not interrupt voice playback")
	}
}
