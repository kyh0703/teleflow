package diago

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"
)

func liveDTMFSender(t *testing.T, ex *Executor) func(string, string, string, string) error {
	t.Helper()
	ex.engine.mu.Lock()
	ex.engine.executor, ex.engine.running, ex.engine.terminal = ex, true, terminalStateRunning
	ex.engine.mu.Unlock()
	return ex.engine.SendLiveDTMF
}

func TestLiveDTMFOnUDPPlayback(t *testing.T) {
	requireUDPNetworking(t)
	t.Run("outgoing", func(t *testing.T) {
		checkLiveDTMFPlayback(t, "caller", "receiver", "PCMA", 8)
	})
	t.Run("incoming", func(t *testing.T) {
		checkLiveDTMFPlayback(t, "receiver", "caller", "PCMU", 0)
	})
}

func checkLiveDTMFPlayback(t *testing.T, player, listener, codec string, audioPT uint8) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
		SipInstanceConfig{ID: "caller", DN: "100", Codecs: []string{codec}},
		SipInstanceConfig{ID: "receiver", DN: "200", Codecs: []string{codec}})
	defer ex.sessions.CloseAll()
	send := liveDTMFSender(t, ex)
	connectTransferWireCall(t, ctx, ex, "caller", "receiver", "primary")
	wireID, _ := ex.sessions.GetSIPCallID(player, "primary")
	peer := ex.sessions.dialogMedia(listener, "primary").MediaSession()
	if err := peer.StopRTP(1, 2*time.Second); err != nil {
		t.Fatal(err)
	}
	var previous rtp.Header
	buf := make([]byte, media.RTPBufSize)
	read := func() rtp.Packet {
		t.Helper()
		var packet rtp.Packet
		if _, err := peer.ReadRTP(buf, &packet); err != nil {
			t.Fatal(err)
		}
		if previous.Version != 0 && (previous.SSRC != packet.SSRC || previous.SequenceNumber+1 != packet.SequenceNumber) {
			t.Fatalf("RTP stream changed: %+v -> %+v", previous, packet.Header)
		}
		previous = packet.Header
		return packet
	}
	play, stop := context.WithCancel(ctx)
	done := make(chan error, 1)
	go func() {
		done <- ex.executePlayAudio(play, player, &GraphNode{CallID: "primary", BuiltinAudio: "hello-en", Data: map[string]any{"playbackMode": "until_bye", "measureRtp": false}})
	}()
	defer func() {
		stop()
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Errorf("stopping playback: %v", err)
		}
	}()
	if first := read(); first.PayloadType != audioPT || len(first.Payload) != 160 {
		t.Fatalf("expected %s playback, got %v", codec, first.Header)
	}
	sent := make(chan error, 1)
	go func() { sent <- send(player, wireID, "5#", "rtp") }()
	var eventTimestamp uint32
	for _, event := range []byte{5, 11} {
		packet := read()
		for packet.PayloadType == audioPT {
			packet = read()
		}
		if packet.Timestamp-eventTimestamp < 800 && event == 11 {
			t.Fatal("consecutive digits overlap in the RTP timeline")
		}
		eventTimestamp = packet.Timestamp
		for i := range 7 {
			if i != 0 {
				packet = read()
			}
			if packet.PayloadType != 101 || len(packet.Payload) != 4 || packet.Payload[0] != event || packet.Marker != (i == 0) || packet.Timestamp != eventTimestamp || (packet.Payload[1]&0x80 != 0) != (i >= 4) {
				t.Fatalf("bad telephone event %d packet %d: %+v %x", event, i, packet.Header, packet.Payload)
			}
		}
	}
	if err := <-sent; err != nil {
		t.Fatal(err)
	}
	if resumed := read(); resumed.PayloadType != audioPT || len(resumed.Payload) != 160 || resumed.Timestamp-eventTimestamp < 800 {
		t.Fatalf("playback did not resume after the last event: %+v", resumed.Header)
	}
	if err := send(listener, wireID, "a*", "sip-info"); err != nil {
		t.Fatal(err)
	}
	inst, err := ex.im.GetInstance(player)
	if err != nil {
		t.Fatal(err)
	}
	dialog, _ := ex.sessions.GetDialog(player, "primary")
	requireSIPInfoDigit(t, ctx, inst, dialog, "", 'A')
	requireSIPInfoDigit(t, ctx, inst, dialog, "", '*')
	want := map[string]string{player: "rtp", listener: "sip-info"}
	for _, log := range events.GetEventsByName(EventActionLog) {
		detail, _ := log.Data["sipMessage"].(map[string]any)
		raw, _ := detail["raw"].(string)
		message := log.Data["message"].(string)
		if strings.Contains(raw, "Signal=") || strings.Contains(message, "5#") || strings.Contains(message, "A*") {
			t.Fatalf("live digits exposed: %v", log.Data)
		}
		if log.Data["source"] != "action" || !strings.Contains(message, "DTMF") {
			continue
		}
		instance := log.Data["instanceId"].(string)
		if mode := want[instance]; mode == "" || !strings.Contains(message, mode) || !strings.Contains(message, "2") || log.Data["callId"] != "primary" || detail["callId"] != wireID {
			t.Fatalf("incorrect live send count, method or correlation: %v", log.Data)
		}
		delete(want, instance)
	}
	if len(want) != 0 {
		t.Fatalf("missing live DTMF actions: %v", want)
	}
}

func TestLiveDTMFRequiresExactConfirmedUDPCall(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	peer := newNATLoopbackSocket(t)
	deadline, _ := ctx.Deadline()
	if err := peer.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	ex, events := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port, SipInstanceConfig{ID: "phone", DN: "100", Codecs: []string{"PCMU"}})
	send := liveDTMFSender(t, ex)
	node := &GraphNode{Number: "200", CallID: "primary"}
	if err := ex.executeMakeCall(ctx, "phone", node); err != nil {
		t.Fatal(err)
	}
	dialog, _ := ex.sessions.GetDialog("phone", "primary")
	defer dialog.Close()
	invite, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
	id := invite.CallID().Value()
	if err := send("phone", id, "8", "sip-info"); err == nil {
		t.Fatal("sent INFO during an unanswered INVITE")
	}
	answer := sip.NewResponseFromRequest(invite, sip.StatusOK, "OK", []byte("v=0\r\no=peer 1 1 IN IP4 127.0.0.1\r\ns=call\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 9000 RTP/AVP 0\r\na=sendrecv\r\n"))
	answer.To().Params.Add("tag", "callee")
	answer.AppendHeader(sip.NewHeader("Contact", "<sip:200@"+peer.LocalAddr().String()+">"))
	answer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	if _, err := peer.WriteToUDP([]byte(answer.String()), addr); err != nil {
		t.Fatal(err)
	}
	readCorrelationWireRequest(t, peer, sip.ACK)
	if err := ex.executeConnected(ctx, "phone", node, time.Second); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ instance, call, digits, mode string }{
		{"other", id, "8", "sip-info"}, {"phone", "primary", "8", "sip-info"}, {"phone", id + " ", "8", "sip-info"},
		{"phone", id, "", "sip-info"}, {"phone", id, "8X", "sip-info"}, {"phone", id, strings.Repeat("1", 33), "sip-info"},
		{"phone", id, "8", "inband"}, {"phone", id, "8", ""},
	} {
		if err := send(tc.instance, tc.call, tc.digits, tc.mode); err == nil {
			t.Fatalf("invalid request accepted: %+v", tc)
		}
	}
	if err := send("phone", id, "8", "rtp"); err == nil || !strings.Contains(err.Error(), "telephone-event") {
		t.Fatalf("audio-only negotiation: %v", err)
	}
	result := make(chan error, 1)
	go func() { result <- send("phone", id, strings.Repeat("#", 32), "sip-info") }()
	info, addr := readCorrelationWireRequest(t, peer, sip.INFO)
	if info.CallID().Value() != id || !strings.HasPrefix(string(info.Body()), "Signal=#\r\n") {
		t.Fatalf("wrong INFO dialog or signal: %s", info)
	}
	if err := send("phone", id, "8", "sip-info"); err == nil {
		t.Fatal("a second live operation bypassed an outstanding INFO request")
	}
	if _, err := peer.WriteToUDP([]byte(sip.NewResponseFromRequest(info, 488, "Not Acceptable Here", nil).String()), addr); err != nil {
		t.Fatal(err)
	}
	if err := <-result; err == nil || !strings.Contains(err.Error(), "488") || strings.Contains(err.Error(), "#") {
		t.Fatalf("missing SIP rejection or digit leak: %v", err)
	}
	for _, log := range events.GetEventsByName(EventActionLog) {
		if log.Data["source"] == "action" && strings.Contains(log.Data["message"].(string), "DTMF") {
			t.Fatalf("logged success on failure: %v", log.Data)
		}
	}
	go func() { result <- send("phone", id, "78", "sip-info") }()
	info, addr = readCorrelationWireRequest(t, peer, sip.INFO)
	ex.sessions.DeleteDialog("phone", "primary")
	if _, err := peer.WriteToUDP([]byte(sip.NewResponseFromRequest(info, 200, "OK", nil).String()), addr); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("continued sending after the selected dialog was removed")
		}
	case <-ctx.Done():
		t.Fatal("waited for an INFO response after the selected dialog was removed")
	}
}

func TestLiveDTMFMasksINFOTraceBodies(t *testing.T) {
	for _, tc := range []struct{ mediaType, body string }{
		{"application/dtmf-relay", "Signal=#\r\nDuration=160\r\n"},
		{"application/dtmf", "*"},
	} {
		info := makeSIPInfoRequest(sip.Uri{Scheme: "sip", Host: "localhost"}, tc.mediaType, tc.body)
		for _, msg := range []sip.Message{info, nil} {
			var data ActionLogEvent
			WithSIPTraceMessage("received", msg, info.String())(&data)
			if raw := data.SIPMessage.Raw; !strings.Contains(raw, tc.mediaType) || strings.Contains(raw, tc.body) {
				t.Fatalf("SIP INFO trace must retain headers and mask the digit: %s", raw)
			}
		}
	}
}
