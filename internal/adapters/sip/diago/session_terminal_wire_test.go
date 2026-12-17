package diago

import (
	"context"
	"fmt"
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func TestTerminalSessionRefreshOnWire(t *testing.T) {
	for _, tc := range []struct {
		method, allow string
		incoming      bool
		interval      int
		want          sip.RequestMethod
	}{
		{"UPDATE", "INVITE, UPDATE", false, 240, sip.UPDATE},
		{"UPDATE", "INVITE", false, 240, sip.INVITE},
		{"INVITE", "INVITE, UPDATE", true, 240, sip.INVITE},
		{"UPDATE", "INVITE, UPDATE", true, 240, sip.UPDATE},
		{"OPTIONS", "INVITE, UPDATE", false, 0, sip.OPTIONS},
		{"OPTIONS", "INVITE, UPDATE", true, 240, sip.OPTIONS},
		{"NONE", "INVITE, UPDATE", true, 0, ""},
	} {
		t.Run(fmt.Sprintf("%s-incoming-%t-as-%s", tc.method, tc.incoming, tc.want), func(t *testing.T) {
			requireUDPNetworking(t)
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			defer cancel()
			pbx := prackWireSocket(t, ctx)
			lines := phoneTestLines(pbx, "200")
			line := lines["200"]
			line.SessionRefreshMethod, line.SessionRefreshIntervalSeconds = tc.method, tc.interval
			lines["200"] = line
			engine := NewEngine(nil)
			engine.im.nextPort = nextAvailableUDPPort(t)
			engine.SetContext(ports.WithPhoneLines(ctx, lines, nil))
			events := &phoneWireEvents{states: make(chan map[string]any, 8)}
			engine.SetEventEmitter(events)
			async := func(f func() error) <-chan error {
				done := make(chan error, 1)
				go func() { done <- f() }()
				return done
			}
			ticks := make(chan *sessionTimerTick, 8)
			register := func(start bool) *net.UDPAddr {
				t.Helper()
				fn := engine.StopScenario
				if start {
					fn = func() error { return engine.StartScenario("operator-phone") }
				}
				done := async(fn)
				req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
				if start {
					engine.im.mu.Lock()
					engine.im.instances["200"].sessionTimerSchedule = sessionTimerTestSchedule(ticks)
					engine.im.mu.Unlock()
				}
				writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
				if err := <-done; err != nil {
					t.Fatal(err)
				}
				return addr
			}
			addr := register(true)
			defer func() {
				if engine.IsRunning() {
					_ = pbx.SetDeadline(time.Now().Add(time.Second))
					done := async(engine.StopScenario)
					var packet [4096]byte
					for {
						n, src, err := pbx.ReadFromUDP(packet[:])
						if err != nil {
							break
						}
						msg, _ := sip.ParseMessage(packet[:n])
						if req, ok := msg.(*sip.Request); ok {
							writePRACKWire(t, pbx, src, sip.NewResponseFromRequest(req, 200, "OK", nil))
							if req.Method == sip.REGISTER {
								break
							}
						}
					}
					<-done
				}
			}()
			events.expect(t, ctx, "200", "ready", "", "")
			var invite *sip.Request
			var response *sip.Response
			if tc.incoming {
				invite = prackWireInvite(pbx, addr, "terminal-call")
				if tc.method == "INVITE" {
					invite.RemoveHeader("Supported")
				}
				invite.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				invite.AppendHeader(sip.NewHeader("Allow", tc.allow))
				invite.SetBody([]byte(wsAudioSDP))
				writePRACKWire(t, pbx, addr, invite)
				readPRACKWireResponse(t, pbx, sip.INVITE, 180)
				events.expect(t, ctx, "200", "incoming", "100", "terminal-call")
				done := async(func() error { return engine.PhoneCommand("200", "answer", "") })
				response = readPRACKWireResponse(t, pbx, sip.INVITE, 200)
				writePRACKWire(t, pbx, addr, prackWireRequest(invite, response, sip.ACK, 0, "initial-ack"))
				if err := <-done; err != nil {
					t.Fatal(err)
				}
			} else {
				if err := engine.PhoneCommand("200", "dial", "100"); err != nil {
					t.Fatal(err)
				}
				invite, _ = readCorrelationWireRequest(t, pbx, sip.INVITE)
				events.expect(t, ctx, "200", "dialing", "100", invite.CallID().Value())
				response = sip.NewResponseFromRequest(invite, 200, "OK", []byte(wsAudioSDP))
				response.To().Params.Add("tag", "remote")
				response.AppendHeader(&sip.ContactHeader{Address: invite.Recipient})
				response.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				response.AppendHeader(sip.NewHeader("Allow", tc.allow))
				if tc.method == "UPDATE" {
					response.AppendHeader(sip.NewHeader("Session-Expires", "180;refresher=uac"))
				}
				writePRACKWire(t, pbx, addr, response)
				readCorrelationWireRequest(t, pbx, sip.ACK)
			}
			id := invite.CallID().Value()
			events.expect(t, ctx, "200", "connected", "100", id)
			local := &invite.MessageData
			role, delay := "uac", 90*time.Second
			from, to := invite.From().Value(), response.To().Value()
			if tc.incoming {
				local, role, delay = &response.MessageData, "uas", 120*time.Second
				from, to = to, from
			}
			if tc.method == "OPTIONS" || tc.method == "NONE" {
				if local.GetHeader("Session-Expires") != nil || local.GetHeader("Min-SE") != nil {
					t.Fatalf("%s proposed a session timer: %s", tc.method, local)
				}
				delay = time.Duration(tc.interval) * time.Second
				if delay == 0 {
					delay = 1800 * time.Second
				}
			} else if headerValue(local.GetHeader("Session-Expires")) != "240;refresher="+role {
				t.Fatalf("missing local proposal: %s", local)
			}
			var next *sessionTimerTick
			if tc.want == "" {
				select {
				case <-ticks:
					t.Fatal("NONE scheduled an active refresh")
				default:
				}
				exercisePassiveUpdates(t, pbx, addr, invite, response)
				held := async(func() error { return engine.PhoneCommand("200", "hold", "") })
				hold, _ := readCorrelationWireRequest(t, pbx, sip.INVITE)
				overlap := prackWireRequest(invite, response, sip.UPDATE, 9, "overlap")
				overlap.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				overlap.SetBody([]byte(wsAudioSDP))
				writePRACKWire(t, pbx, addr, overlap)
				readPRACKWireResponse(t, pbx, sip.UPDATE, 491)
				heldAnswer := sip.NewResponseFromRequest(hold, 200, "OK", []byte(strings.Replace(wsAudioSDP, "sendrecv", "recvonly", 1)))
				heldAnswer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
				writePRACKWire(t, pbx, addr, heldAnswer)
				readCorrelationWireRequest(t, pbx, sip.ACK)
				if err := <-held; err != nil {
					t.Fatal(err)
				}
				events.expect(t, ctx, "200", "held", "100", id)
			} else {
				tick := awaitSessionTimerTick(t, ctx, ticks, delay)
				done := make(chan struct{})
				go func() { defer close(done); tick.fire() }()
				req, _ := readCorrelationWireRequest(t, pbx, tc.want)
				if req.From().Value() != from || req.To().Value() != to || req.CallID().Value() != id || req.CSeq().SeqNo <= invite.CSeq().SeqNo {
					t.Fatalf("refresh left the dialog: %s", req)
				}
				res := sip.NewResponseFromRequest(req, 200, "OK", nil)
				if tc.want == sip.OPTIONS {
					if len(req.Body()) != 0 || req.GetHeader("Session-Expires") != nil || req.GetHeader("Min-SE") != nil {
						t.Fatalf("OPTIONS acted as an RFC 4028 refresh: %s", req)
					}
				} else {
					expires := fmt.Sprintf("%d;refresher=uac", 2*delay/time.Second)
					if headerValue(req.GetHeader("Session-Expires")) != expires {
						t.Fatalf("wrong negotiated interval: %s", req)
					}
					res.AppendHeader(sip.NewHeader("Session-Expires", expires))
					if tc.want == sip.INVITE {
						res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
						res.SetBody([]byte(wsAudioSDP))
					}
				}
				writePRACKWire(t, pbx, addr, res)
				if tc.want == sip.INVITE {
					readCorrelationWireRequest(t, pbx, sip.ACK)
				}
				select {
				case <-done:
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				}
				next = awaitSessionTimerTick(t, ctx, ticks, delay)
			}
			var inFlight chan struct{}
			if tc.want == sip.OPTIONS {
				inFlight = make(chan struct{})
				go func() { defer close(inFlight); next.fire() }()
				readCorrelationWireRequest(t, pbx, sip.OPTIONS)
			}
			hangup := async(func() error { return engine.PhoneCommand("200", "hangup", "") })
			bye, _ := readCorrelationWireRequest(t, pbx, sip.BYE)
			writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(bye, 200, "OK", nil))
			if err := <-hangup; err != nil {
				t.Fatal(err)
			}
			events.expect(t, ctx, "200", "ended", "100", id)
			if inFlight != nil {
				select {
				case <-inFlight:
				case <-ctx.Done():
					t.Fatal("BYE did not cancel the outstanding in-dialog OPTIONS")
				}
			}
			if next != nil {
				if !next.stopped.Load() {
					t.Fatal("refresh remained scheduled after BYE")
				}
				next.fire()
			}
			register(false)
		})
	}
}

func exercisePassiveUpdates(t *testing.T, pbx *net.UDPConn, addr *net.UDPAddr, invite *sip.Request, ok *sip.Response) {
	t.Helper()
	for _, method := range []sip.RequestMethod{sip.OPTIONS, sip.UPDATE} {
		unmatched := prackWireRequest(invite, ok, method, 1, "unmatched-"+string(method))
		unmatched.To().Params.Add("tag", "unknown-dialog")
		writePRACKWire(t, pbx, addr, unmatched)
		readPRACKWireResponse(t, pbx, method, 481)
	}
	hold := strings.Replace(wsAudioSDP, "sendrecv", "sendonly", 1)
	for i, tc := range []struct {
		method     sip.RequestMethod
		mime, body string
		status     int
	}{
		{sip.OPTIONS, "", "", 200},
		{sip.UPDATE, "", "", 200},
		{sip.UPDATE, "text/plain", "invalid", 415},
		{sip.UPDATE, "application/sdp", "invalid", 488},
		{sip.UPDATE, "application/sdp", strings.Replace(hold, "v=0", "v=4", 1), 488},
		{sip.UPDATE, "application/sdp", strings.Replace(hold, "30200", "70000", 1), 488},
		{sip.UPDATE, "application/sdp", hold, 200},
		{sip.INVITE, "application/sdp", wsAudioSDP, 200},
	} {
		seq := uint32(i + 1)
		req := prackWireRequest(invite, ok, tc.method, seq, fmt.Sprintf("refresh-%d", i))
		req.AppendHeader(sip.HeaderClone(invite.Contact()))
		if tc.mime != "" {
			req.AppendHeader(sip.NewHeader("Content-Type", tc.mime))
			req.SetBody([]byte(tc.body))
		}
		writePRACKWire(t, pbx, addr, req)
		res := readPRACKWireResponse(t, pbx, tc.method, tc.status)
		if tc.method == sip.OPTIONS && !strings.Contains(headerValue(res.GetHeader("Allow")), "UPDATE") {
			t.Errorf("OPTIONS did not advertise UPDATE: %s", res)
		}
		if tc.status != 200 || tc.method == sip.OPTIONS {
			continue
		}
		if res.Contact() == nil || res.GetHeader("Session-Expires") != nil || (len(res.Body()) == 0) != (tc.body == "") {
			t.Fatalf("unexpected passive response: %s", res)
		}
		if tc.body != "" {
			mode := "a=recvonly"
			if tc.method == sip.INVITE {
				mode = "a=sendrecv"
				writePRACKWire(t, pbx, addr, prackWireRequest(invite, res, sip.ACK, seq, "reinvite-ack"))
			}
			if headerValue(res.GetHeader("Content-Type")) != "application/sdp" || !strings.Contains(string(res.Body()), mode) {
				t.Fatalf("wrong SDP answer: %s", res)
			}
		}
	}
}
