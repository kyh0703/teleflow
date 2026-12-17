package diago

import (
	"context"
	"errors"
	"net"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago/media"
	"github.com/pion/rtp"
)

func TestAsteriskEchoResumesSecureAudioAfterHold(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_ASTERISK_ECHO") != "1" {
		t.Skip("run with task test:asterisk-echo")
	}
	beforePath, beforePCM := writeAsteriskEchoSignal(t, 310)
	heldPath, _ := writeAsteriskEchoSignal(t, 710)
	afterPath, afterPCM := writeAsteriskEchoSignal(t, 1110)
	ctx, cancel := context.WithTimeout(t.Context(), 7*time.Second)
	defer cancel()
	ex, events := connectAsteriskEcho(t, ctx, true)
	const caller = "caller"
	node := &GraphNode{}
	call, m := ex.sessions.dialogWithMedia(caller, callIDOrDefault(node))
	if call == nil || m == nil {
		t.Fatal("no negotiated dialog after initial ACK")
	}
	initial := call.DialogSIP()
	callID := initial.InviteRequest.CallID().Value()
	fromTag := initial.InviteRequest.From().Params.GetOr("tag", "")
	toTag := initial.InviteResponse.To().Params.GetOr("tag", "")
	cseq := initial.InviteRequest.CSeq().SeqNo

	t.Log("before hold")
	measureAsteriskEcho(t, ctx, m, beforePath, beforePCM, true)
	if err := ex.executeHold(ctx, caller, node); err != nil {
		t.Fatal(err)
	}
	requireAsteriskEchoReinvite(t, events, callID, fromTag, toTag, cseq+1, "sendonly", "recvonly", true)
	if _, err := playAudioFile(ctx, m, heldPath); err != nil {
		t.Fatalf("sending hold probe: %v", err)
	}
	assertAsteriskEchoHeld(t, m.RTPSession())
	if err := ex.executeRetrieve(ctx, caller, node); err != nil {
		t.Fatal(err)
	}
	requireAsteriskEchoReinvite(t, events, callID, fromTag, toTag, cseq+2, "sendrecv", "sendrecv", true)
	t.Log("after retrieve")
	measureAsteriskEcho(t, ctx, m, afterPath, afterPCM, true)
	releaseAsteriskEcho(t, ctx, ex, events, true)
}

func assertAsteriskEchoHeld(t *testing.T, session *media.RTPSession) {
	t.Helper()
	if err := session.Sess.StopRTP(1, 250*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	var buf [1500]byte
	var packet rtp.Packet
	for {
		n, err := session.ReadRTP(buf[:], &packet)
		if err != nil {
			var timeout net.Error
			if errors.As(err, &timeout) && timeout.Timeout() {
				t.Log("no echo audio delivered during hold")
				return
			}
			t.Fatalf("reading held media: %v", err)
		}
		if n > 0 && len(packet.Payload) > 0 {
			t.Fatal("echo audio was delivered during hold")
		}
	}
}

func requireAsteriskEchoReinvite(t *testing.T, events *TestEventEmitter, callID, fromTag, toTag string, cseq uint32, offer, answer string, secure bool) {
	t.Helper()
	transport := "UDP/RTP"
	if secure {
		transport = "TLS/SRTP"
	}
	var sequence [3]int64
	for _, event := range events.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if event.Data["source"] != "sip" || msg["callId"] != callID || msg["cseq"] != cseq {
			continue
		}
		step, direction := -1, ""
		switch {
		case msg["method"] == "INVITE" && msg["direction"] == "sent" && msg["messageType"] == "request":
			step, direction = 0, offer
		case msg["method"] == "INVITE" && msg["direction"] == "received" && msg["messageType"] == "response" && msg["responseCode"] == 200:
			step, direction = 1, answer
		case msg["method"] == "ACK" && msg["direction"] == "sent" && msg["messageType"] == "request":
			step = 2
		default:
			continue
		}
		if msg["fromTag"] != fromTag || msg["toTag"] != toTag {
			t.Fatalf("CSeq %d changed dialog identity", cseq)
		}
		if secure {
			requireAsteriskTLSTrace(t, msg, direction != "")
		} else {
			raw, _ := msg["raw"].(string)
			if !strings.Contains(raw, "\nVia: SIP/2.0/UDP ") {
				t.Fatalf("CSeq %d %s did not use UDP", cseq, msg["method"])
			}
			if direction != "" && (!strings.Contains(raw, "RTP/AVP ") || strings.Contains(raw, "a=crypto:")) {
				t.Fatalf("CSeq %d %s did not negotiate plaintext RTP", cseq, msg["direction"])
			}
		}
		if direction != "" && msg["audioDirection"] != direction {
			t.Fatalf("CSeq %d %s: expected %s audio, got %v", cseq, msg["direction"], direction, msg["audioDirection"])
		}
		if sequence[step] == 0 {
			sequence[step], _ = event.Data["sequence"].(int64)
		}
	}
	if sequence[0] == 0 || sequence[0] >= sequence[1] || sequence[1] >= sequence[2] {
		t.Fatalf("CSeq %d did not complete re-INVITE/200/ACK on the original %s dialog: %v", cseq, transport, sequence)
	}
	t.Logf("%s re-INVITE %d: %s/%s, 200 and ACK on the original dialog", transport, cseq, offer, answer)
}
