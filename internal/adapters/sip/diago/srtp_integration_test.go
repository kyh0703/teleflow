package diago

import (
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func TestSIPTLSAndSRTPOverLoopback(t *testing.T) {
	for _, tc := range []struct {
		name                       string
		callerSecure, sessionTimer bool
	}{
		{name: "encrypted-dtmf", callerSecure: true},
		{name: "plaintext-offer-rejected"},
		{name: "session-refresh-keeps-encrypted-media", callerSecure: true, sessionTimer: true},
	} {
		name, callerSecure := tc.name, tc.callerSecure
		t.Run(name, func(t *testing.T) {
			cert, key := newSIPTLSFixture(t)
			listener, err := net.Listen("tcp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			port := listener.Addr().(*net.TCPAddr).Port
			if err := listener.Close(); err != nil {
				t.Fatal(err)
			}
			eng, repo, events := newTestEngine(t, 19000)
			if tc.sessionTimer {
				eng.SetContext(ports.WithSessionTimerChecks(t.Context()))
			}
			endpoint := func(dn string, secure bool) map[string]any {
				return map[string]any{"dn": dn, "register": false, "pbxTransport": "TLS", "pbxHost": "localhost", "tlsServerName": "localhost", "tlsCaFile": cert, "tlsCertFile": cert, "tlsKeyFile": key, "srtp": secure, "codecs": []string{"PCMU"}}
			}
			receiver := endpoint("200", true)
			receiver["useCustomLocalEndpoint"] = true
			receiver["localIp"] = "127.0.0.1"
			receiver["localPort"] = fmt.Sprint(port)
			nodes := []FlowNode{
				{ID: "caller", Type: "sipInstance", Data: endpoint("100", callerSecure)},
				{ID: "receiver", Type: "sipInstance", Data: receiver},
				{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "targetUri": fmt.Sprintf("sips:200@127.0.0.1:%d", port)}},
				{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": 2000}},
				{ID: "send-digit", Type: "command", Data: map[string]any{"command": "SendDTMF", "digits": "51"}},
				{ID: "release", Type: "command", Data: map[string]any{"command": "Release"}},
				{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "timeout": 2000}},
				{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer"}},
				{ID: "receive-digit", Type: "event", Data: map[string]any{"event": "DtmfReceived", "expectedDigit": "1", "timeout": 2000}},
				{ID: "bye", Type: "event", Data: map[string]any{"event": "Disconnected", "timeout": 2000}},
			}
			callerChain := []string{"caller", "dial", "connected", "send-digit", "release"}
			if tc.sessionTimer {
				nodes = append(nodes,
					FlowNode{ID: "hold", Type: "command", Data: map[string]any{"command": "Hold"}},
					FlowNode{ID: "retrieve", Type: "command", Data: map[string]any{"command": "Retrieve"}},
				)
				callerChain = []string{"caller", "dial", "connected", "hold", "retrieve", "send-digit", "release"}
			}
			var edges []FlowEdge
			for _, chain := range [][]string{callerChain, {"receiver", "incoming", "answer", "receive-digit", "bye"}} {
				for i := 1; i < len(chain); i++ {
					edges = append(edges, FlowEdge{ID: chain[i], Source: chain[i-1], Target: chain[i], SourceHandle: "success"})
				}
			}
			scn, err := repo.CreateScenario(t.Context(), "default", name)
			if err != nil {
				t.Fatal(err)
			}
			if err := repo.SaveScenario(t.Context(), scn.ID, buildTestFlowData(t, nodes, edges)); err != nil {
				t.Fatal(err)
			}
			if err := eng.StartScenario(scn.ID); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if eng.IsRunning() {
					_ = eng.StopScenario()
				}
			})
			terminal := EventCompleted
			if !callerSecure {
				terminal = EventFailed
			}
			if !waitForEvent(t, events, terminal, 5*time.Second) {
				var actions []string
				for _, event := range events.GetEventsByName(EventActionLog) {
					actions = append(actions, fmt.Sprint(event.Data["message"]))
				}
				t.Fatalf("missing terminal event %s; actions: %v; failures: %+v", terminal, actions, events.GetEventsByName(EventFailed))
			}
			var secureOffer, secureAnswer, rejected bool
			secureRefreshes := make(map[uint32]bool)
			for _, event := range events.GetEventsByName(EventActionLog) {
				message, _ := event.Data["sipMessage"].(map[string]any)
				if message["method"] != "INVITE" {
					continue
				}
				raw, _ := message["raw"].(string)
				if strings.Contains(raw, "inline:") {
					t.Fatal("wire trace exposed an SDES key")
				}
				if code, _ := message["responseCode"].(int); code == sip.StatusNotAcceptableHere {
					rejected = true
				}
				if strings.Contains(raw, "RTP/SAVP") && strings.Contains(raw, "a=crypto:[redacted]") {
					secureOffer = secureOffer || message["messageType"] == "request"
					secureAnswer = secureAnswer || message["responseCode"] == sip.StatusOK
					if event.Data["source"] == "sip" && message["messageType"] == "request" && message["inDialog"] == true && message["sessionExpires"] == uint32(90) {
						if cseq, ok := message["cseq"].(uint32); ok {
							secureRefreshes[cseq] = true
						}
					}
				}
			}
			if callerSecure {
				if !secureOffer || !secureAnswer || !waitForNodeState(t, events, "receive-digit", NodeStateCompleted, time.Millisecond) {
					t.Fatalf("expected negotiated secure media and decoded DTMF, got SDP offer=%v answer=%v", secureOffer, secureAnswer)
				}
			} else if !rejected {
				t.Fatal("missing SIP 488 for a plaintext offer to the SRTP endpoint")
			}
			if tc.sessionTimer && len(secureRefreshes) != 2 {
				t.Fatalf("Hold and Retrieve did not each send a secure timer-bearing re-INVITE: %v", secureRefreshes)
			}
		})
	}
}
