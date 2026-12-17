package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"testing"
	"time"

	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/compiler"

	"teleflow/internal/core/execution/ports"
)

func TestPoolFailurePolicyOnWire(t *testing.T) {
	for _, tc := range []struct {
		name                           string
		continueOnFailure, stop        bool
		started, succeeded, failed     int
		timedOut, canceled, notStarted int
	}{
		{name: "default fails fast", started: 1, failed: 1, notStarted: 2},
		{name: "load drains requested calls", continueOnFailure: true, started: 3, succeeded: 1, failed: 1, timedOut: 1},
		{name: "stop cancels in-flight work", continueOnFailure: true, stop: true, started: 1, canceled: 1, notStarted: 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requireUDPNetworking(t)
			wireCtx, stopWire := context.WithTimeout(t.Context(), 4*time.Second)
			defer stopWire()
			ctx, stopPool := context.WithCancel(wireCtx)
			defer stopPool()
			peer, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer peer.Close()
			deadline, _ := wireCtx.Deadline()
			if err := peer.SetReadDeadline(deadline); err != nil {
				t.Fatal(err)
			}
			port := peer.LocalAddr().(*net.UDPAddr).Port
			ex, events := newCorrelationWireExecutor(t, wireCtx, port, SipInstanceConfig{ID: "caller", DN: "1001", Codecs: []string{"PCMU"}})
			ex.engine.executor = ex
			connectedTimeout := 200
			if tc.stop {
				connectedTimeout = 2000
			}
			poolData := map[string]any{"pbxHost": "127.0.0.1", "pbxPort": fmt.Sprint(port), "ani": "1001", "cps": 50, "maxCall": 3, "concurrencyCall": 1}
			if tc.continueOnFailure {
				poolData["continueOnCallFailure"] = true
			}
			graph, err := compiler.ParseScenario(buildTestFlowData(t, []FlowNode{
				{ID: "caller", Type: "trunkPool", Data: poolData},
				{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "600"}},
				{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected", "timeout": connectedTimeout}},
				{ID: "release", Type: "command", Data: map[string]any{"command": "Release"}},
			}, []FlowEdge{
				{ID: "e1", Source: "caller", Target: "dial", SourceHandle: "success"},
				{ID: "e2", Source: "dial", Target: "connected", SourceHandle: "success"},
				{ID: "e3", Source: "connected", Target: "release", SourceHandle: "success"},
			}))
			if err != nil {
				t.Fatal(err)
			}
			done := make(chan error, 1)
			go func() { done <- ex.engine.executeStartPool(ctx, "caller", graph.Instances["caller"]) }()
			respond := func(req *sip.Request, addr *net.UDPAddr, code int, reason string, body []byte) {
				t.Helper()
				resp := sip.NewResponseFromRequest(req, code, reason, body)
				if len(body) != 0 {
					resp.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
					resp.AppendHeader(sip.NewHeader("Contact", fmt.Sprintf("<sip:600@127.0.0.1:%d>", port)))
				}
				if _, err := peer.WriteToUDP([]byte(resp.String()), addr); err != nil {
					t.Fatal(err)
				}
			}
			invite, addr := readCorrelationWireRequest(t, peer, sip.INVITE)
			firstID := invite.CallID().Value()
			if !tc.stop {
				respond(invite, addr, 486, "Busy Here", nil)
				readCorrelationWireRequest(t, peer, sip.ACK)
				if tc.continueOnFailure {
					invite, addr = readCorrelationWireRequest(t, peer, sip.INVITE)
				}
			}
			if tc.continueOnFailure {
				respond(invite, addr, 180, "Ringing", nil)
				if tc.stop {
					waitRemoteAnswerLog(t, events, "Waiting for Connected", time.Second)
					stopPool()
				}
				cancelReq, cancelAddr := readCorrelationWireRequest(t, peer, sip.CANCEL)
				if cancelReq.CallID().Value() != invite.CallID().Value() {
					t.Fatal("cleanup CANCEL went to the wrong call")
				}
				respond(cancelReq, cancelAddr, 200, "OK", nil)
				respond(invite, addr, 487, "Request Terminated", nil)
				readCorrelationWireRequest(t, peer, sip.ACK)
				if !tc.stop {
					next, nextAddr := readCorrelationWireRequest(t, peer, sip.INVITE)
					if next.CallID().Value() == invite.CallID().Value() {
						t.Fatal("pool reused the rejected call's identity")
					}
					sdp := fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=Echo\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\na=sendrecv\r\n", port)
					respond(next, nextAddr, 200, "OK", []byte(sdp))
					readCorrelationWireRequest(t, peer, sip.ACK)
					bye, byeAddr := readCorrelationWireRequest(t, peer, sip.BYE)
					respond(bye, byeAddr, 200, "OK", nil)
				}
			}
			select {
			case err := <-done:
				switch {
				case tc.stop:
					if !errors.Is(err, context.Canceled) {
						t.Fatalf("expected cancellation, got %v", err)
					}
				case tc.continueOnFailure:
					if err != nil {
						t.Fatalf("load did not drain: %v", err)
					}
				default:
					var response *sipgo.ErrDialogResponse
					if !errors.As(err, &response) || response.Res.StatusCode != 486 {
						t.Fatalf("expected the first 486, got %v", err)
					}
				}
			case <-wireCtx.Done():
				t.Fatal("pool did not finish")
			}
			samples := events.GetEventsByName(ports.EventPoolLoad)
			if len(samples) == 0 {
				t.Fatal("missing pool load sample")
			}
			final, _ := samples[len(samples)-1].Data["sample"].(ports.PoolLoadSample)
			if !final.Final || final.Planned != 3 || final.Active != 0 || final.PeakActive != 1 || final.Started != tc.started ||
				final.Succeeded != tc.succeeded || final.Failed != tc.failed || final.TimedOut != tc.timedOut ||
				final.Canceled != tc.canceled || final.NotStarted != tc.notStarted {
				t.Fatalf("unexpected final outcomes: %+v", final)
			}
			if !tc.stop {
				seen := map[string]bool{}
				for _, entry := range events.GetEventsByName(EventActionLog) {
					if entry.Data["level"] != "error" || entry.Data["callId"] != "caller-call-1" {
						continue
					}
					if entry.Data["sipCallId"] != firstID {
						t.Fatalf("failure lost SIP identity after dialog cleanup: %v", entry.Data)
					}
					seen[fmt.Sprint(entry.Data["nodeId"])] = true
				}
				if !seen["dial"] || !seen["connected"] {
					t.Fatalf("missing setup failure evidence: %v", seen)
				}
				if final.Invites != tc.started || final.Resolved != tc.started || final.Answered != tc.succeeded ||
					final.Codes[486] != 1 || final.Codes[200] != tc.succeeded || final.Connected != 0 ||
					final.Ended != tc.succeeded || final.LastFailedCallID != invite.CallID().Value() {
					t.Fatalf("load counters do not match peer INVITEs: %+v", final)
				}
			}
			if !final.LoadMeasured || final.Invites != tc.started || final.Answered != tc.succeeded || final.Connected != 0 {
				t.Fatalf("wire activity did not match the peer: %+v", final)
			}
			if len(ex.sessions.snapshotDialogs()) != 0 {
				t.Fatal("pool left active dialogs behind")
			}
		})
	}
}
