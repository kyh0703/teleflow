package diago

import (
	"bytes"
	"context"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/pkg/eventhandler"
)

func TestTransferWireFieldsRequireSIPEnvelopes(t *testing.T) {
	const token = "12345678-90ab-4def-8123-456789abcdef"
	const terminated = "Event: ReFeR;ID=42\r\nSubscription-State: Terminated;reason=noresource\r\nContent-Type: message/sipfrag;version=2.0\r\n"
	for _, tc := range []struct {
		name, method, direction, headers, body string
		want                                   map[string]any
	}{
		{"refer", "REFER", "sent", "r: <sip:300@localhost?x-teleflow-correlation-id=" + token + "&rEpLaCeS=consult%40phone%3BTo-Tag%3DTarget%3BFrom-Tag%3DCaller>\r\n", "", map[string]any{"transferToken": token, "referTarget": "300", "replacesCallId": "consult@phone", "replacesFromTag": "Caller", "replacesToTag": "Target"}},
		{"duplicate URI Replaces", "REFER", "sent", "Refer-To: <sip:300@localhost?Replaces=old%3Bto-tag%3DT%3Bfrom-tag%3DF&Replaces=new%3Bto-tag%3DT%3Bfrom-tag%3DF>\r\n", "", map[string]any{"referTarget": "300"}},
		{"duplicate URI marker", "REFER", "sent", "Refer-To: <sip:300@localhost?X-TeleFlow-Correlation-ID=" + token + "&X-TeleFlow-Correlation-ID=" + token + ">\r\n", "", map[string]any{"referTarget": "300"}},
		{"invite", "INVITE", "received", "Replaces: consult@phone;TO-TAG=Target;FROM-TAG=Caller\r\nX-TeleFlow-Correlation-ID: " + token + "\r\n", "", map[string]any{"correlationToken": token, "replacesCallId": "consult@phone", "replacesFromTag": "Caller", "replacesToTag": "Target"}},
		{"invalid replaces", "INVITE", "received", "Replaces: consult@phone;to-tag=Target;from-tag=Caller;From-Tag=Other\r\n", "", nil},
		{"invalid tag", "INVITE", "received", "Replaces: consult@phone;to-tag=Target;from-tag=Call er\r\n", "", nil},
		{"notify", "NOTIFY", "received", terminated, "SIP/2.0 486 Busy Here\r\n", map[string]any{"referStatus": 486, "referEventId": uint32(42)}},
		{"notify no ID", "NOTIFY", "sent", strings.Replace(terminated, ";ID=42", "", 1), "SIP/2.0 200 OK", map[string]any{"referStatus": 200}},
		{"active notify", "NOTIFY", "received", strings.Replace(terminated, "Terminated", "active", 1), "SIP/2.0 200 OK", nil},
		{"unrelated event", "NOTIFY", "received", strings.Replace(terminated, "ReFeR", "presence", 1), "SIP/2.0 200 OK", nil},
		{"invalid status line", "NOTIFY", "sent", terminated, "BAD/2.0 200 OK", nil},
		{"invalid explicit ID", "NOTIFY", "received", strings.Replace(terminated, "ID=42", "ID=+42", 1), "SIP/2.0 200 OK", nil},
		{"empty explicit ID", "NOTIFY", "received", strings.Replace(terminated, "ID=42", "ID", 1), "SIP/2.0 200 OK", nil},
		{"provisional status", "NOTIFY", "received", terminated, "SIP/2.0 180 Ringing", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := fmt.Sprintf("%s sip:200@localhost SIP/2.0\r\nFrom: <sip:100@localhost>;tag=Caller\r\nTo: <sip:200@localhost>\r\nCall-ID: original\r\nCSeq: 42 %s\r\n%sContent-Length: %d\r\n\r\n%s", tc.method, tc.method, tc.headers, len(tc.body), tc.body)
			msg, err := sipWireParser.ParseSIP([]byte(raw))
			if err != nil {
				t.Fatal(err)
			}
			var wire, synthetic ActionLogEvent
			WithSIPTraceMessage(tc.direction, msg)(&wire)
			withSIPMessageDetail(tc.direction, msg, false)(&synthetic)
			for _, key := range []string{"transferToken", "correlationToken", "referTarget", "replacesCallId", "replacesFromTag", "replacesToTag", "referStatus", "referEventId"} {
				if got := wire.SIPMessage.Map()[key]; got != tc.want[key] {
					t.Errorf("wire %s = %v, want %v", key, got, tc.want[key])
				}
				if _, ok := synthetic.SIPMessage.Map()[key]; ok {
					t.Errorf("synthetic event exposed %s", key)
				}
			}
		})
	}
}

func TestCheckedTransferSIPLifecycle(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name           string
		attended       bool
		peerCaller     bool
		consultInbound bool
		reject         bool
	}{
		{name: "blind with answering peer"},
		{name: "attended with calling peer", attended: true, peerCaller: true},
		{name: "attended with inbound consultation", attended: true, consultInbound: true},
		{name: "blind rejected by target", reject: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(ports.WithTransferChecks(t.Context()), 5*time.Second)
			defer cancel()
			ex, events := newCorrelationWireExecutor(t, ctx, nextAvailableUDPPort(t),
				SipInstanceConfig{ID: "transferor", DN: "100"}, SipInstanceConfig{ID: "peer", DN: "200"}, SipInstanceConfig{ID: "target", DN: "300"})
			defer ex.sessions.CloseAll()
			original := &GraphNode{CallID: "original", Timeout: 3 * time.Second}
			consult := &GraphNode{CallID: "consult"}
			replaced := &GraphNode{CallID: "replacement"}
			caller, callee := "transferor", "peer"
			if tc.peerCaller {
				caller, callee = callee, caller
			}
			connectTransferWireCall(t, ctx, ex, caller, callee, original.CallID)
			originalID, _ := ex.sessions.GetSIPCallID("transferor", original.CallID)
			var consultID string
			if tc.attended {
				consultCaller, consultCallee := "transferor", "target"
				if tc.consultInbound {
					consultCaller, consultCallee = consultCallee, consultCaller
				}
				connectTransferWireCall(t, ctx, ex, consultCaller, consultCallee, consult.CallID)
				consultID, _ = ex.sessions.GetSIPCallID("target", consult.CallID)
			}
			target, err := ex.im.GetInstance("target")
			if err != nil {
				t.Fatal(err)
			}
			result := make(chan error, 1)
			go func() {
				headers := wireStageHeaders("transfer", "only")
				if tc.attended {
					result <- ex.executeMuteTransfer(ctx, "transferor", &GraphNode{PrimaryCallID: original.CallID, ConsultCallID: consult.CallID, Timeout: original.Timeout, SIPHeaders: headers})
					return
				}
				result <- ex.executeBlindTransfer(ctx, "transferor", &GraphNode{CallID: original.CallID, TargetUser: "300", TargetHost: fmt.Sprintf("127.0.0.1:%d", target.Port), Timeout: original.Timeout, SIPHeaders: headers})
			}()
			if err := ex.executeIncoming(ctx, "target", replaced, 3*time.Second); err != nil {
				t.Fatal(err)
			}
			replacementID, _ := ex.sessions.GetSIPCallID("target", replaced.CallID)
			select {
			case err := <-result:
				t.Fatalf("transfer completed before the target answered: %v", err)
			default:
			}
			if tc.attended {
				if id, _ := ex.sessions.GetSIPCallID("target", consult.CallID); id == "" || id != consultID || id == replacementID {
					t.Fatalf("consult and replacement must coexist as distinct calls: %q / %q", id, replacementID)
				}
			}
			if tc.reject {
				if err := ex.executeReject(ctx, "target", &GraphNode{CallID: replaced.CallID, ResponseCode: 486}); err != nil {
					t.Fatal(err)
				}
			} else if err := ex.executeAnswer(ctx, "target", replaced); err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-result:
				if tc.reject {
					if err == nil || !strings.Contains(err.Error(), "486") {
						t.Fatalf("expected terminal target rejection, got %v", err)
					}
				} else if err != nil {
					t.Fatal(err)
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			if !tc.reject {
				transferred := &GraphNode{CallID: original.CallID, Event: string(eventhandler.SIPEventTransferred), Timeout: 150 * time.Millisecond}
				if err := ex.executeEvent(ctx, "peer", transferred); err != nil {
					t.Fatalf("peer missed transfer when the scenario waiter arrived after handoff: %v", err)
				}
				peerDialog, _ := ex.sessions.GetDialog("peer", original.CallID)
				if peerDialog == nil || dialogSIPCallID(peerDialog) != replacementID || peerDialog.Context().Err() != nil {
					t.Fatal("peer did not retain the confirmed replacement dialog")
				}
				peerMedia := ex.sessions.dialogMedia("peer", original.CallID)
				targetMedia := ex.sessions.dialogMedia("target", replaced.CallID)
				if peerMedia == nil || targetMedia == nil {
					t.Fatal("missing media on the referred dialog")
				}
				for _, probe := range []struct {
					fromPeer bool
					sample   byte
				}{
					{true, 0x23},
					{false, 0x42},
				} {
					sender, receiver := targetMedia.MediaSession(), peerMedia.MediaSession()
					if probe.fromPeer {
						sender, receiver = receiver, sender
					}
					packet := earlyMediaTestPacket(0, 1, probe.sample)
					if err := sender.WriteRTP(&packet); err != nil {
						t.Fatalf("send referred RTP: %v", err)
					}
					if err := receiver.StopRTP(1, time.Second); err != nil {
						t.Fatal(err)
					}
					var buf [2048]byte
					var got rtp.Packet
					if _, err := receiver.ReadRTP(buf[:], &got); err != nil || !bytes.Equal(got.Payload, packet.Payload) {
						t.Fatalf("referred RTP did not reach opposite leg: %v", err)
					}
				}
				if err := ex.executeRelease(ctx, "peer", original); err != nil {
					t.Fatalf("release of actual referred dialog: %v", err)
				}
			}
			find := func(instance, direction, method, id string, code int) map[string]any {
				for _, event := range events.GetEventsByName(EventActionLog) {
					msg, _ := event.Data["sipMessage"].(map[string]any)
					if event.Data["source"] != "sip" || event.Data["instanceId"] != instance || msg["direction"] != direction || msg["method"] != method || msg["callId"] != id {
						continue
					}
					if code == 0 && msg["messageType"] == "request" || msg["responseCode"] == code || msg["referStatus"] == code {
						return msg
					}
				}
				return nil
			}
			refer := find("transferor", "sent", "REFER", originalID, 0)
			invite := find("target", "received", "INVITE", replacementID, 0)
			marker, _ := refer["transferToken"].(string)
			if uuid.Validate(marker) != nil || refer["referTarget"] != "300" || invite["correlationToken"] != marker {
				t.Fatalf("REFER marker must reach the target as a new INVITE header: %v / %v", refer, invite)
			}
			assertWireStages(t, refer["raw"].(string), "transfer", "only")
			assertWireStages(t, invite["raw"].(string))
			if !tc.reject {
				bye := find("peer", "received", "BYE", originalID, 0)
				assertWireStages(t, bye["raw"].(string))
			}
			line, _, _ := strings.Cut(invite["raw"].(string), "\r\n")
			if strings.Contains(line, marker) || strings.Contains(line, "Replaces") || find(caller, "sent", "INVITE", originalID, 0)["correlationToken"] != nil {
				t.Fatal("transfer marker leaked onto the request URI or the ordinary INVITE")
			}
			if tc.attended {
				if invite["replacesCallId"] != consultID || refer["replacesCallId"] != consultID || invite["replacesFromTag"] != refer["replacesFromTag"] || invite["replacesToTag"] != refer["replacesToTag"] || find("transferor", "received", "BYE", consultID, 200) == nil {
					t.Fatal("attended replacement did not match the consult dialog and its BYE")
				}
			}
			status := 200
			if tc.reject {
				status = 486
			}
			notify := find("transferor", "received", "NOTIFY", originalID, status)
			if notify == nil || notify["referEventId"] != refer["cseq"] {
				t.Fatalf("final NOTIFY did not identify its REFER: %v / %v", notify, refer)
			}
			originalBye := find("transferor", "received", "BYE", originalID, 200)
			if tc.reject {
				if originalBye != nil || find("transferor", "received", "NOTIFY", originalID, 200) != nil {
					t.Fatal("failed transfer must not claim success or hang up the primary leg")
				}
			} else if originalBye == nil || find("target", "received", "ACK", replacementID, 0) == nil || find("peer", "received", "BYE", replacementID, 200) == nil {
				t.Fatal("missing successful original BYE, referred ACK, or successful referred BYE")
			}
		})
	}
}

func connectTransferWireCall(t *testing.T, ctx context.Context, ex *Executor, caller, callee, id string) {
	t.Helper()
	target, err := ex.im.GetInstance(callee)
	if err != nil {
		t.Fatal(err)
	}
	uri := "sip:" + target.Config.DN + "@" + net.JoinHostPort("127.0.0.1", fmt.Sprint(target.Port))
	if err := ex.executeMakeCall(ctx, caller, &GraphNode{CallID: id, TargetURI: uri}); err != nil {
		t.Fatal(err)
	}
	node := &GraphNode{CallID: id}
	if err := ex.executeIncoming(ctx, callee, node, 3*time.Second); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeAnswer(ctx, callee, node); err != nil {
		t.Fatal(err)
	}
	if err := ex.executeConnected(ctx, caller, node, 3*time.Second); err != nil {
		t.Fatal(err)
	}
}
