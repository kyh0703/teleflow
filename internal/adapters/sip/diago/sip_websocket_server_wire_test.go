package diago

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/gobwas/ws"

	"teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testsuite"
	"teleflow/internal/app/scenario/templates"
)

type wsHandsetTest struct {
	t                  *testing.T
	eng                *Engine
	events             *TestEventEmitter
	id, url, transport string
	dialer             ws.Dialer
}

func newHandsetTest(t *testing.T, transport, kind string, webRTC bool) *wsHandsetTest {
	t.Helper()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	if err := ln.Close(); err != nil {
		t.Fatal(err)
	}
	req := templates.Request{Kind: kind, Name: "device", Extension: "100", WSPeerDN: "200", LocalPort: port, WSPath: "/sip", Transport: transport, WSWebRTC: webRTC}
	dialer := ws.Dialer{Protocols: []string{"sip"}, Timeout: 2 * time.Second}
	if transport == "WSS" {
		req.TLSCertFile, req.TLSKeyFile = newSIPTLSFixture(t)
		cert, err := os.ReadFile(req.TLSCertFile)
		if err != nil {
			t.Fatal(err)
		}
		pool := x509.NewCertPool()
		pool.AppendCertsFromPEM(cert)
		dialer.TLSConfig = &tls.Config{RootCAs: pool}
	}
	flow, err := templates.Build(req, 0)
	if err != nil {
		t.Fatal(err)
	}
	eng, repo, events := newTestEngine(t, 19000)
	scn, err := repo.CreateScenario(t.Context(), "default", kind)
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveScenario(t.Context(), scn.ID, flow.FlowData); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if eng.IsRunning() {
			_ = eng.StopScenario()
		}
	})
	return &wsHandsetTest{t, eng, events, scn.ID, strings.ToLower(transport) + "://127.0.0.1:" + strconv.Itoa(port) + "/sip", transport, dialer}
}

func startHandsetTest(t *testing.T, transport, kind string, webRTC bool) *wsHandsetTest {
	t.Helper()
	h := newHandsetTest(t, transport, kind, webRTC)
	if err := h.eng.StartScenario(h.id); err != nil {
		t.Fatal(err)
	}
	return h
}

func TestSIPWebSocketServerSuite(t *testing.T) {
	h := newHandsetTest(t, "WS", templates.WSIncoming, false)
	service := execution.NewService(h.eng)
	service.SetEventEmitter(h.events)
	done := make(chan error, 1)
	go func() {
		summary, err := service.RunMonitoredSuite("handset", []testsuite.Item{{ScenarioID: h.id, Expectations: []string{"CALL RX INVITE -> TX INVITE=200 -> RX ACK"}}})
		if err == nil && (len(summary.Results) != 1 || summary.Results[0].State != "passed") {
			err = fmt.Errorf("incoming suite failed: %+v", summary.Results)
		}
		done <- err
	}()
	if !waitForEvent(t, h.events, EventStarted, time.Second) {
		t.Fatal("suite did not start listener")
	}
	p := h.dial()
	p.register("200", 1, "<"+p.contact+">", "120", 200)
	p.call(true, "sip:100@localhost")
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("suite did not record the inbound call verdict")
	}
}

func TestSIPWebSocketServerRegisterTimeout(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		e := NewEngine(nil)
		events := &TestEventEmitter{}
		e.SetEventEmitter(events)
		cfg := SipInstanceConfig{WSPeerDN: "200", PBXTransport: "WS", WSPath: "/sip"}
		e.im.instances["p"] = &ManagedInstance{Config: cfg, registrar: &wsRegistrar{cfg: cfg, ready: make(chan struct{})}, Port: 8080}
		start := time.Now()
		err := e.executeWSHandset(t.Context(), "p", &GraphNode{Command: "MakeCall"})
		states := events.GetEventsByName(EventInstanceState)
		if !errors.Is(err, context.DeadlineExceeded) || !strings.Contains(err.Error(), "REGISTER") || time.Since(start) != 30*time.Second || len(states) != 2 || states[1].Data["newState"] != NodeStateFailed || len(events.GetEventsByName(EventNodeState)) > 0 {
			t.Fatalf("wrong registration timeout: %v %+v", err, states)
		}
	})
}

func TestSIPWebSocketServerDisconnectWhileAwaitingACK(t *testing.T) {
	h := startHandsetTest(t, "WSS", templates.WSIncoming, false)
	p := h.dial()
	p.register("200", 1, "<"+p.contact+">", "120", 200)
	p.invite("sip:100@localhost")
	p.receive(sip.INVITE, 180)
	p.receive(sip.INVITE, 200)
	if err := p.conn.Close(); err != nil {
		t.Fatal(err)
	}
	if !waitForEvent(t, h.events, EventFailed, 2*time.Second) {
		t.Fatal("call without ACK did not fail on disconnect")
	}
	if audio := negotiatedAudioLogs(t, h.events); len(audio) != 0 {
		t.Fatalf("unacknowledged answer reported negotiated audio: %v", audio)
	}
}

func TestSIPWebSocketServerDisconnectDuringCall(t *testing.T) {
	h := startHandsetTest(t, "WSS", templates.WSIncoming, false)
	p := h.dial()
	p.register("200", 1, "<"+p.contact+">", "120", 200)
	p.invite("sip:100@localhost")
	p.receive(sip.INVITE, 180)
	ok := p.receive(sip.INVITE, 200).(*sip.Response)
	p.send(fmt.Sprintf("ACK %s SIP/2.0\r\nVia: SIP/2.0/WSS device.invalid;branch=z9hG4bK-%s;rport\r\n%s\r\n%s\r\nCall-ID: %s\r\nCSeq: 1 ACK\r\nMax-Forwards: 70\r\nContent-Length: 0\r\n\r\n", ok.Contact().Address.String(), sip.GenerateTagN(12), ok.From(), ok.To(), ok.CallID().Value()))
	if !waitForNodeState(t, h.events, "hold-call", NodeStateRunning, 2*time.Second) {
		t.Fatalf("call did not reach the hold step after ACK: %+v", h.events.GetEventsByName(EventNodeState))
	}
	if err := p.conn.Close(); err != nil {
		t.Fatal(err)
	}
	if !waitForEvent(t, h.events, EventFailed, 2*time.Second) {
		t.Fatal("established call did not fail when the registered WebSocket closed")
	}
	if audio := negotiatedAudioLogs(t, h.events); len(audio) != 1 {
		t.Fatalf("established call reported %d negotiated audio events, want 1", len(audio))
	}
}

func (h *wsHandsetTest) dial() wsWirePeer {
	h.t.Helper()
	conn, br, hs, err := h.dialer.Dial(h.t.Context(), h.url)
	if err != nil {
		h.t.Fatal(err)
	}
	h.t.Cleanup(func() { conn.Close() })
	if hs.Protocol != "sip" || br != nil {
		h.t.Fatal("unexpected upgrade")
	}
	if err := conn.SetDeadline(time.Now().Add(6 * time.Second)); err != nil {
		h.t.Fatal(err)
	}
	return wsWirePeer{t: h.t, conn: conn, client: true, transport: h.transport, contact: "sip:browser@device.invalid;transport=ws"}
}

func (p wsWirePeer) register(dn string, seq int, contact, expires string, status int) *sip.Response {
	p.t.Helper()
	headers := ""
	if contact != "" {
		headers += "Contact: " + contact + "\r\n"
	}
	if expires != "" {
		headers += "Expires: " + expires + "\r\n"
	}
	p.send(fmt.Sprintf("REGISTER sip:localhost SIP/2.0\r\nVia: SIP/2.0/%s device.invalid;branch=z9hG4bK-%s;rport\r\nFrom: <sip:%s@localhost>;tag=caller\r\nTo: <sip:%s@localhost>\r\nCall-ID: device-registration\r\nCSeq: %d REGISTER\r\n%sMax-Forwards: 70\r\nContent-Length: 0\r\n\r\n", p.transport, sip.GenerateTagN(12), dn, dn, seq, headers))
	return p.receive(sip.REGISTER, status).(*sip.Response)
}

func TestSIPWebSocketServerCall(t *testing.T) {
	for _, transport := range []string{"WS", "WSS"} {
		for _, kind := range []string{templates.WSIncoming, templates.WSOutgoing} {
			t.Run(transport+"/"+kind, func(t *testing.T) {
				h := startHandsetTest(t, transport, kind, false)
				p := h.dial()
				reg := p.register("200", 1, "<"+p.contact+">;expires=120", "0", 200)
				if reg.Contact() == nil || reg.Contact().Address.String() != p.contact || reg.Contact().Params.GetOr("expires", "") != "120" {
					t.Fatalf("wrong registration: %v", reg)
				}
				id := p.call(kind == templates.WSIncoming, "sip:100@localhost")
				if id == reg.CallID().Value() {
					t.Fatal("dialog reused REGISTER Call-ID")
				}
				if !waitForEvent(t, h.events, EventCompleted, time.Second) {
					t.Fatalf("handset run failed: %v", h.events.GetEventsByName(EventFailed))
				}
				checkWebSocketTrace(t, h.events, p, reg.CallID().Value(), id, true, kind == templates.WSIncoming, "")
			})
		}
	}
}

func checkWebSocketTrace(t *testing.T, events *TestEventEmitter, peer wsWirePeer, registration, dialog string, server, incoming bool, digest string) {
	t.Helper()
	send, receive := "sent", "received"
	if server {
		send, receive = receive, send
	}
	rule := "INVITE=200"
	if incoming {
		rule = "CALL RX INVITE -> TX INVITE=200 -> RX ACK"
	}
	expectation, err := sipcheck.Parse(rule)
	if err != nil {
		t.Fatal(err)
	}
	tracker := sipcheck.NewTracker([]sipcheck.Expectation{expectation}, false)
	var request, registered, invite bool
	var registrationPackets int
	for _, event := range events.GetEventsByName(EventActionLog) {
		tracker.Observe(event.Data)
		if event.Data["source"] != "sip" {
			continue
		}
		msg, _ := event.Data["sipMessage"].(map[string]any)
		assertTraceSockets(t, msg, peer.transport, peer.conn.RemoteAddr().String(), peer.conn.LocalAddr().String())
		if server {
			if msg["routeKind"] != "handset" || msg["pbxId"] != nil {
				t.Fatalf("registered handset reported as %v/%v", msg["routeKind"], msg["pbxId"])
			}
		} else if id, _ := msg["pbxId"].(string); msg["routeKind"] != "pbx" || id == "" {
			t.Fatalf("WebSocket client missing PBX route: %v/%q", msg["routeKind"], id)
		}
		raw, _ := msg["raw"].(string)
		if strings.Contains(raw, "wire-pass") || digest != "" && strings.Contains(raw, digest) {
			t.Fatal("exposed SIP credentials")
		}
		switch msg["method"] {
		case "REGISTER":
			registrationPackets++
			if raw == "" {
				t.Error("REGISTER trace has no wire evidence")
			}
			if msg["callId"] != registration {
				t.Fatal("REGISTER trace lost its Call-ID")
			}
			if msg["messageType"] == "request" && msg["direction"] == send {
				request = true
			}
			if request && msg["direction"] == receive && msg["responseCode"] == 200 {
				registered = true
			}
		case "INVITE", "ACK", "BYE":
			if server && !incoming && msg["method"] == "INVITE" && msg["messageType"] == "request" && msg["to"] != "200" {
				t.Fatal("outgoing call trace used the Contact token instead of the registered number")
			}
			if msg["callId"] != dialog || !registered {
				t.Fatalf("unexpected %s trace before registration or with wrong Call-ID", msg["method"])
			}
			invite = true
		}
	}
	want := 6
	if server {
		want = 2
	}
	if registrationPackets != want {
		t.Fatalf("expected one event per REGISTER request or response, got %d, want %d", registrationPackets, want)
	}
	if result := tracker.Finish("completed", "", nil); !invite || !result.Passed {
		t.Fatalf("did not pass %s: %+v", rule, result.CallChecks)
	}
	audio := negotiatedAudioLogs(t, events)
	if len(audio) != 1 || audio[0]["instanceLabel"] != "100" {
		t.Fatalf("want one negotiated codec for phone 100, got %v", audio)
	}
	checkNegotiatedAudio(t, audio[0], dialog, "PCMU", 0, 0)
}

func TestSIPWebSocketServerDialogStaysOnOriginalSocket(t *testing.T) {
	h := startHandsetTest(t, "WSS", templates.WSOutgoing, false)
	first, second := h.dial(), h.dial()
	first.register("200", 1, "<"+first.contact+">", "90", 200)
	invite := first.receive(sip.INVITE, 0).(*sip.Request)
	first.register("200", 2, "*", "0", 200)
	second.register("200", 3, "<sip:replacement@other.invalid;transport=ws>", "90", 200)
	first.answer(invite)
	bye := first.receive(sip.BYE, 0).(*sip.Request)
	if bye.CallID().Value() != invite.CallID().Value() {
		t.Fatal("wrong dialog after new registration")
	}
	first.send(sip.NewResponseFromRequest(bye, 200, "OK", nil).String())
	if !waitForEvent(t, h.events, EventCompleted, time.Second) {
		t.Fatal("call changed sockets after re-registration")
	}
}

func TestSIPWebSocketServerRejectsPlainRTPAnswerInBrowserMode(t *testing.T) {
	h := startHandsetTest(t, "WS", templates.WSOutgoing, true)
	p := h.dial()
	p.register("200", 1, "<"+p.contact+">", "90", 200)
	invite := p.receive(sip.INVITE, 0).(*sip.Request)
	p.answer(invite)
	bye := p.receive(sip.BYE, 0).(*sip.Request)
	p.send(sip.NewResponseFromRequest(bye, 200, "OK", nil).String())
	if !waitForEvent(t, h.events, EventFailed, time.Second) || len(h.events.GetEventsByName(EventCompleted)) != 0 {
		t.Fatal("plain RTP answer satisfied WebRTC negotiation")
	}
	if audio := negotiatedAudioLogs(t, h.events); len(audio) != 0 {
		t.Fatalf("failed WebRTC negotiation reported a codec: %v", audio)
	}
}

func TestSIPWebSocketServerAdmission(t *testing.T) {
	h := startHandsetTest(t, "WS", templates.WSIncoming, false)
	for _, tc := range []struct{ path, origin, protocol string }{{"/other", "", "sip"}, {"/sip?x", "", "sip"}, {"/sip", "https://not-local.example", "sip"}, {"/sip", "", "other"}} {
		dialer := h.dialer
		if tc.origin != "" {
			dialer.Header = ws.HandshakeHeaderHTTP(http.Header{"Origin": {tc.origin}})
		}
		dialer.Protocols = []string{tc.protocol}
		conn, _, _, err := dialer.Dial(t.Context(), strings.TrimSuffix(h.url, "/sip")+tc.path)
		if err == nil {
			conn.Close()
			t.Fatalf("accepted invalid upgrade %+v", tc)
		}
	}
	a, b := h.dial(), h.dial()
	contact := "<" + a.contact + ">"
	a.invite("sip:100@localhost")
	a.receive(sip.INVITE, 403)
	a.register("999", 1, contact, "120", 403)
	for _, bad := range []string{"-1", "oops", "4294967296"} {
		a.register("200", 2, contact+";expires="+bad, "120", 400)
	}
	a.register("200", 2, contact, "invalid", 400)
	a.register("200", 2, contact, "-1", 400)
	a.register("200", 2, "*", "", 400)
	a.register("200", 2, "*", "120", 400)
	a.register("200", 2, "", "120", 400)
	a.register("200", 2, contact+", <sip:b@host.invalid>", "120", 400)
	a.register("200", 2, "<sip:b@host.invalid;transport=tcp>", "120", 400)
	a.register("200", 2, contact, "120", 200)
	a.register("200", 3, contact, "240", 200)
	a.register("200", 2, contact, "0", 400)
	b.register("200", 4, contact, "120", 403)
	b.invite("sip:100@localhost")
	b.receive(sip.INVITE, 403)
	a.register("200", 4, contact, "0", 200)
	b.register("200", 5, contact, "120", 200)
	b.register("200", 6, "*", "0", 200)
	a.register("200", 7, contact, "1", 200)
	time.Sleep(1100 * time.Millisecond)
	b.register("200", 8, contact, "120", 200)
	if err := b.conn.Close(); err != nil {
		t.Fatal(err)
	}
	rejoined := h.dial()
	rejoined.register("200", 9, contact, "", 200)
	rejoined.call(true, "sip:100@localhost")
	if !waitForEvent(t, h.events, EventCompleted, time.Second) {
		t.Fatal("call not completed after reregistration")
	}
}

func TestSIPWebSocketServerStopAndReuse(t *testing.T) {
	h := startHandsetTest(t, "WS", templates.WSOutgoing, false)
	if !waitForEvent(t, h.events, EventInstanceState, time.Second) || len(h.events.GetEventsByName(EventNodeState)) != 0 {
		t.Fatal("dial ran before registration")
	}
	if err := h.eng.StopScenario(); err != nil {
		t.Fatal(err)
	}
	if !waitForEvent(t, h.events, EventStopped, time.Second) || len(h.events.GetEventsByName(EventFailed)) != 0 {
		t.Fatal("registration stop reported as failure")
	}
	if err := h.eng.StartScenario(h.id); err != nil {
		t.Fatal(err)
	}
	p := h.dial()
	p.register("200", 1, "<"+p.contact+">", "120", 200)
	p.receive(sip.INVITE, 0)
	if err := p.conn.Close(); err != nil {
		t.Fatal(err)
	}
	if !waitForEvent(t, h.events, EventFailed, 2*time.Second) {
		t.Fatal("dropped call did not fail")
	}
}
