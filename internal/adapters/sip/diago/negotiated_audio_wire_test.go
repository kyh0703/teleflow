package diago

import (
	"context"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
)

func negotiatedAudioLogs(t *testing.T, events *TestEventEmitter) []map[string]any {
	t.Helper()
	var logs []map[string]any
	for _, event := range events.GetEventsByName(EventActionLog) {
		data := event.Data
		if _, exists := data["negotiatedAudio"]; !exists {
			continue
		}
		if data["source"] != "action" || data["sipMessage"] != nil || data["raw"] != nil || data["timestamp"].(int64) <= 0 || data["sequence"].(int64) <= 0 {
			t.Fatalf("negotiation was not a distinct, sequenced action: %v", data)
		}
		logs = append(logs, data)
	}
	return logs
}

func checkNegotiatedAudio(t *testing.T, data map[string]any, callID, codec string, tx, rx int) {
	t.Helper()
	audio, _ := data["negotiatedAudio"].(map[string]any)
	message, _ := data["message"].(string)
	if audio["callId"] != callID || audio["codec"] != codec || audio["clockRate"] != 8000 || audio["txPayload"] != tx || audio["rxPayload"] != rx ||
		!strings.Contains(message, codec+"/8000") || !strings.Contains(message, fmt.Sprintf("TX PT %d", tx)) || !strings.Contains(message, fmt.Sprintf("RX PT %d", rx)) {
		t.Fatalf("want %s on %s with TX %d RX %d, got %v", codec, callID, tx, rx, data)
	}
}

func TestNegotiatedAudioFollowsReInvitePayloadMapping(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	peer := newNATLoopbackSocket(t)
	deadline, _ := ctx.Deadline()
	if err := peer.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	ex, events := newCorrelationWireExecutor(t, ctx, peer.LocalAddr().(*net.UDPAddr).Port,
		SipInstanceConfig{ID: "caller", DN: "100", Codecs: []string{"PCMU", "PCMA"}})
	defer ex.sessions.CloseAll()
	node := &GraphNode{Number: "200", CallID: "primary"}
	if err := ex.executeMakeCall(ctx, "caller", node); err != nil {
		t.Fatal(err)
	}
	answer := func(sdp string) *sip.Request {
		t.Helper()
		invite, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
		response := sip.NewResponseFromRequest(invite, sip.StatusOK, "OK", []byte(sdp))
		response.To().Params.Add("tag", "callee")
		response.AppendHeader(sip.NewHeader("Contact", "<sip:200@"+peer.LocalAddr().String()+">"))
		response.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		if _, err := peer.WriteToUDP([]byte(response.String()), addr); err != nil {
			t.Fatal(err)
		}
		ack, _ := readCorrelationWireRequest(t, peer, sip.ACK)
		if ack.CallID().Value() != invite.CallID().Value() || ack.CSeq().SeqNo != invite.CSeq().SeqNo {
			t.Fatal("ACK does not match INVITE")
		}
		return invite
	}
	initial := answer(wsAudioSDP)
	if err := ex.executeConnected(ctx, "caller", node, time.Second); err != nil {
		t.Fatal(err)
	}
	held := make(chan error, 1)
	go func() { held <- ex.executeHold(ctx, "caller", node) }()
	reinvite := answer("v=0\r\no=peer 123 124 IN IP4 127.0.0.1\r\ns=call\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 30200 RTP/AVP 101 112\r\na=rtpmap:101 telephone-event/8000\r\na=rtpmap:112 PCMA/8000\r\na=recvonly\r\n")
	if err := <-held; err != nil {
		t.Fatal(err)
	}
	logs := negotiatedAudioLogs(t, events)
	if len(logs) != 2 {
		t.Fatalf("want initial and renegotiated audio, got %v", logs)
	}
	checkNegotiatedAudio(t, logs[0], initial.CallID().Value(), "PCMU", 0, 0)
	checkNegotiatedAudio(t, logs[1], reinvite.CallID().Value(), "PCMA", 112, 8)
	for i, invite := range []*sip.Request{initial, reinvite} {
		audio := logs[i]["negotiatedAudio"].(map[string]any)
		if logs[i]["callId"] != "primary" || logs[i]["instanceId"] != "caller" || audio["cseq"] != invite.CSeq().SeqNo {
			t.Fatalf("negotiation not linked to INVITE %v: %v", invite.CSeq(), logs[i])
		}
	}
}
