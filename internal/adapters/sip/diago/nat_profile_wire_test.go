package diago

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/sdp/v3"
)

const natProfileLoopback = "127.0.0.1"

func TestNATProfileSignalingAndMediaOnWire(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name, transport string
		bindIP, localIP string
		sipIP, mediaIP  string
		sipPort         int
		sharedEndpoint  bool
		direct          bool
	}{
		{name: "UDP profile bind", transport: "udp", bindIP: natProfileLoopback, sipIP: "198.51.100.7", sipPort: 35060, mediaIP: "203.0.113.22"},
		{name: "UDP advertised IPv6", transport: "udp", bindIP: natProfileLoopback, sipIP: "2001:db8::7", sipPort: 35060, mediaIP: "2001:db8::22"},
		{name: "TCP node bind wins with direct INVITE", transport: "tcp", bindIP: "192.0.2.15", localIP: natProfileLoopback, sipIP: "198.51.100.7", direct: true},
		{name: "TLS public IP does not change SDP", transport: "tls", bindIP: natProfileLoopback, sipIP: "198.51.100.7", sipPort: 35061},
		{name: "WS public address", transport: "ws", bindIP: natProfileLoopback, sipIP: "198.51.100.7", sipPort: 35080},
		{name: "WSS public address", transport: "wss", bindIP: natProfileLoopback, sipIP: "198.51.100.7", sipPort: 35443},
		{name: "TCP translated port shared between nodes", transport: "tcp", bindIP: natProfileLoopback, sipIP: natProfileLoopback, sharedEndpoint: true},
		{name: "manual endpoint without profile", transport: "udp", localIP: natProfileLoopback},
		{name: "wildcard defaults", transport: "udp", localIP: "0.0.0.0"},
		{name: "UDP wildcard profile with translated signaling and media", transport: "udp", bindIP: "0.0.0.0", sipIP: "198.51.100.7", sipPort: 35060, mediaIP: "203.0.113.22"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
			defer cancel()
			var certFile, keyFile string
			if tc.transport == "tls" || tc.transport == "wss" {
				certFile, keyFile = newSIPTLSFixture(t)
			}
			peer, requests, peerPort := startNATProfileSIPPeer(t, tc.transport, certFile, keyFile)
			config := SipInstanceConfig{
				ID: "phone", DN: "4701", Codecs: []string{"PCMU"}, Register: true,
				PBXHost: natProfileLoopback, PBXPort: strconv.Itoa(peerPort), PBXTransport: tc.transport,
				TLSCertFile: certFile, TLSKeyFile: keyFile, TLSCAFile: certFile,
				UseCustomLocalEndpoint: tc.localIP != "", LocalIP: tc.localIP,
				NATBindIP: tc.bindIP, NATSIPIP: tc.sipIP, NATSIPPort: tc.sipPort, NATMediaIP: tc.mediaIP,
			}
			if config.UseCustomLocalEndpoint && tc.transport == "udp" {
				config.LocalPort = nextAvailableUDPPort(t)
			}
			chains := map[string]*InstanceChain{}
			if tc.sharedEndpoint {
				listener, err := net.Listen("tcp4", natProfileLoopback+":0")
				if err != nil {
					t.Fatal(err)
				}
				config.NATSIPPort = listener.Addr().(*net.TCPAddr).Port
				if err := listener.Close(); err != nil {
					t.Fatal(err)
				}
				sibling := config
				sibling.ID, sibling.DN = "sibling", "4702"
				sibling.UseCustomLocalEndpoint, sibling.LocalIP, sibling.LocalPort = true, natProfileLoopback, config.NATSIPPort
				chains[sibling.ID] = &InstanceChain{Config: sibling}
			}
			chains[config.ID] = &InstanceChain{Config: config}
			engine, events := NewEngine(nil), &TestEventEmitter{}
			engine.SetEventEmitter(events)
			im := engine.im
			t.Cleanup(func() { _ = im.Cleanup() })
			if err := im.CreateInstances(&ExecutionGraph{Instances: chains}); err != nil {
				t.Fatal(err)
			}
			if err := im.StartServing(ctx); err != nil {
				t.Fatalf("start SIP listener on local address: %v", err)
			}
			inst, err := im.GetInstance(config.ID)
			if err != nil {
				t.Fatal(err)
			}
			if config.LocalPort != 0 && inst.Port != config.LocalPort {
				t.Fatalf("listener port = %d, want node's port %d", inst.Port, config.LocalPort)
			}
			wantSIPIP, wantSIPPort := tc.sipIP, config.NATSIPPort
			if wantSIPIP == "" {
				wantSIPIP = natProfileLoopback
			}
			if tc.localIP == "0.0.0.0" {
				wantSIPIP = tc.localIP
			}
			if wantSIPPort == 0 {
				wantSIPPort = inst.Port
			}
			wantMediaBind := natProfileLoopback
			if tc.localIP == "0.0.0.0" || tc.bindIP == "0.0.0.0" {
				ip, _, err := sip.ResolveInterfacesIP("ip4", nil)
				if err != nil {
					t.Skipf("wildcard media requires a local IPv4 interface: %v", err)
				}
				wantMediaBind = ip.String()
			}
			wantMediaIP := tc.mediaIP
			if wantMediaIP == "" {
				wantMediaIP = wantMediaBind
			}
			recipient, opts, err := buildRegisterRecipient(config)
			if err != nil {
				t.Fatal(err)
			}
			inst.traceFn = im.registrationTraceFallback(config)
			tx, err := newManagedRegisterTransaction(ctx, inst, recipient, opts)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = tx.Close() })
			if err := tx.Register(ctx); err != nil {
				t.Fatalf("REGISTER: %v", err)
			}
			registered := receiveNATProfileMessage(t, ctx, requests)
			registerContact := assertNATProfileContact(t, registered, tc.transport, wantSIPIP, wantSIPPort)
			assertNATProfileVia(t, registered, wantSIPIP, wantSIPPort)
			assertNATProfileSource(t, registered, inst.Port, tc.transport == "udp")
			if err := tx.Unregister(ctx); err != nil {
				t.Fatalf("unregister: %v", err)
			}
			removed := receiveNATProfileMessage(t, ctx, requests)
			assertNATProfileVia(t, removed, wantSIPIP, wantSIPPort)
			assertNATProfileSource(t, removed, inst.Port, tc.transport == "udp")
			unregisterContact := assertNATProfileContact(t, removed, tc.transport, wantSIPIP, wantSIPPort)
			if unregisterContact.Address.String() != registerContact.Address.String() || unregisterContact.Params.GetOr("expires", "") != "0" {
				t.Fatalf("unregister Contact = %s, want REGISTER Contact %s with expires=0", unregisterContact, registerContact)
			}

			target := sip.Uri{Scheme: "sip", User: "peer", Host: natProfileLoopback, Port: peerPort}
			transport, err := prepareOutboundRecipient(&target, config)
			if err != nil {
				t.Fatal(err)
			}
			var headers []sip.Header
			if !tc.direct {
				inviteOptions, err := buildOutboundInviteOptions(ctx, inst)
				if err != nil {
					t.Fatal(err)
				}
				headers = inviteOptions.Headers
			}
			dialog, err := inst.UA.NewDialog(target, diago.NewDialogOptions{Transport: transport})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = dialog.Close() })
			_, err = dialog.Invite(ctx, diago.InviteClientOptions{Headers: headers})
			var rejected *sipgo.ErrDialogResponse
			if !errors.As(err, &rejected) || rejected.Res.StatusCode != sip.StatusBusyHere {
				t.Fatalf("INVITE should receive the loopback peer's 486 response, got %v", err)
			}
			invite := receiveNATProfileMessage(t, ctx, requests)
			assertNATProfileContact(t, invite, tc.transport, wantSIPIP, wantSIPPort)
			if !tc.direct && invite.From().Address.Host != natProfileLoopback {
				t.Fatalf("SIP advertisement changed caller identity: %s", invite.From())
			}
			if tc.sipIP != "" {
				assertNATProfileVia(t, invite, wantSIPIP, wantSIPPort)
			}
			assertNATProfileSource(t, invite, inst.Port, tc.transport == "udp")
			peerAddr := net.JoinHostPort(natProfileLoopback, strconv.Itoa(peerPort))
			for _, req := range []*sip.Request{registered, invite} {
				local := req.Source()
				if tc.localIP == "0.0.0.0" || tc.bindIP == "0.0.0.0" {
					local = ""
				}
				var sent, received bool
				for _, event := range events.GetEventsByName(EventActionLog) {
					msg, _ := event.Data["sipMessage"].(map[string]any)
					if msg["callId"] != req.CallID().Value() || msg["method"] != string(req.Method) || msg["cseq"] != req.CSeq().SeqNo {
						continue
					}
					if msg["direction"] == "sent" && msg["messageType"] == "response" {
						t.Fatalf("peer response incorrectly attributed to the requesting phone: %v", msg["sourceAddr"])
					}
					if got := event.Data["instanceId"]; got != config.ID {
						t.Fatalf("outbound %s trace attributed to %q, want %q", req.Method, got, config.ID)
					}
					assertTraceSockets(t, msg, strings.ToUpper(tc.transport), local, peerAddr)
					sent = sent || msg["direction"] == "sent" && msg["messageType"] == "request"
					received = received || msg["direction"] == "received" && msg["messageType"] == "response"
				}
				if !sent || !received {
					t.Fatalf("%s trace missing: sent=%t received=%t", req.Method, sent, received)
				}
			}
			assertNATProfileSDP(t, invite, wantMediaIP)

			if tc.sipIP != "" {
				assertNATProfileAnswer(t, ctx, peer, inst, wantSIPIP, wantSIPPort, wantMediaIP, wantMediaBind)
			}
		})
	}
}

func startNATProfileSIPPeer(t *testing.T, transport, certFile, keyFile string) (*sipgo.UserAgent, <-chan *sip.Request, int) {
	t.Helper()
	uaOpts := []sipgo.UserAgentOption{}
	var listenerTLS *tls.Config
	if transport == "tls" || transport == "wss" {
		outbound, listener, err := loadSIPTLSConfigs(SipInstanceConfig{TLSCertFile: certFile, TLSKeyFile: keyFile, TLSCAFile: certFile})
		if err != nil {
			t.Fatal(err)
		}
		uaOpts = append(uaOpts, sipgo.WithUserAgenTLSConfig(outbound))
		listenerTLS = listener
	}
	ua, err := sipgo.NewUA(uaOpts...)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ua.Close() })
	server, err := sipgo.NewServer(ua)
	if err != nil {
		t.Fatal(err)
	}
	requests := make(chan *sip.Request, 4)
	server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
		requests <- req.Clone()
		_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil))
	})
	server.OnInvite(func(req *sip.Request, tx sip.ServerTransaction) {
		requests <- req.Clone()
		_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBusyHere, "Busy Here", nil))
	})
	server.OnAck(func(*sip.Request, sip.ServerTransaction) {})
	if transport == "udp" {
		conn, err := net.ListenPacket("udp4", natProfileLoopback+":0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.Close() })
		go func() { _ = server.ServeUDP(conn) }()
		return ua, requests, conn.LocalAddr().(*net.UDPAddr).Port
	}
	listener, err := net.Listen("tcp4", natProfileLoopback+":0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	switch transport {
	case "wss":
		go func() { _ = server.ServeWSS(tls.NewListener(listener, listenerTLS)) }()
	case "ws":
		go func() { _ = server.ServeWS(listener) }()
	case "tls":
		go func() { _ = server.ServeTLS(tls.NewListener(listener, listenerTLS)) }()
	default:
		go func() { _ = server.ServeTCP(listener) }()
	}
	return ua, requests, listener.Addr().(*net.TCPAddr).Port
}

func assertNATProfileAnswer(t *testing.T, ctx context.Context, peer *sipgo.UserAgent, inst *ManagedInstance, wantIP string, wantPort int, wantMediaIP, wantMediaBind string) {
	t.Helper()
	client, err := sipgo.NewClient(peer, sipgo.WithClientNAT())
	if err != nil {
		t.Fatal(err)
	}
	transport := inst.Config.PBXTransport
	target := sip.Uri{Scheme: "sip", User: inst.Config.DN, Host: natProfileLoopback, Port: inst.Port}
	if _, err := prepareOutboundRecipient(&target, inst.Config); err != nil {
		t.Fatal(err)
	}
	callerMedia := newNATLoopbackSocket(t)
	contact := sip.ContactHeader{Address: sip.Uri{Scheme: target.Scheme, User: "peer", Host: natProfileLoopback}}
	dialogUA := sipgo.DialogUA{Client: client, ContactHDR: contact, RewriteContact: true}
	req := sip.NewRequest(sip.INVITE, target)
	req.SetTransport(strings.ToUpper(transport))
	req.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	req.SetBody(fmt.Appendf(nil, "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=loopback\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio %d RTP/AVP 0\r\na=rtpmap:0 PCMU/8000\r\n", callerMedia.LocalAddr().(*net.UDPAddr).Port))
	out, err := dialogUA.WriteInvite(ctx, req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = out.Close() })
	in := receiveNATProfileMessage(t, ctx, inst.incomingCh).dialog
	type answer struct {
		media *diago.DialogMedia
		err   error
	}
	answered := make(chan answer, 1)
	go func() {
		m, err := in.Answer(diago.AnswerOptions{})
		answered <- answer{m, err}
	}()
	if err := out.WaitAnswer(ctx, sipgo.AnswerOptions{}); err != nil {
		t.Fatalf("wait for inbound answer: %v", err)
	}
	assertNATProfileContact(t, out.InviteResponse, transport, wantIP, wantPort)
	rtpPort := assertNATProfileSDP(t, out.InviteResponse, wantMediaIP)
	if err := out.Ack(ctx); err != nil {
		t.Fatalf("ACK inbound answer: %v", err)
	}
	result := receiveNATProfileMessage(t, ctx, answered)
	if result.err != nil {
		t.Fatal(result.err)
	}
	t.Cleanup(func() { _ = result.media.Close() })
	addr := result.media.MediaSession().Laddr
	if addr.IP.String() != wantMediaBind || addr.Port != rtpPort {
		t.Fatalf("RTP bound at %s, want %s using the SDP port %d", &addr, wantMediaBind, rtpPort)
	}
	if err := out.Bye(ctx); err != nil {
		t.Fatalf("BYE after inbound answer: %v", err)
	}
}

func assertNATProfileContact(t *testing.T, msg interface {
	Contact() *sip.ContactHeader
	StartLine() string
}, transport, wantIP string, wantPort int) *sip.ContactHeader {
	t.Helper()
	contact := msg.Contact()
	if contact == nil || strings.Trim(contact.Address.Host, "[]") != wantIP || contact.Address.Port != wantPort || contact.Address.IsEncrypted() != (transport == "tls" || transport == "wss") {
		t.Fatalf("%s: Contact = %v, want %s:%d over %s", msg.StartLine(), contact, wantIP, wantPort, transport)
	}
	if transport == "wss" {
		transport = "ws"
	}
	if transport != "udp" && contact.Address.UriParams.GetOr("transport", "") != transport {
		t.Fatalf("%s: stream Contact must name its transport: %v", msg.StartLine(), contact)
	}
	return contact
}

func assertNATProfileVia(t *testing.T, req *sip.Request, wantIP string, wantPort int) {
	t.Helper()
	via := req.Via()
	if via == nil || strings.Trim(via.Host, "[]") != wantIP || via.Port != wantPort || !via.Params.Has("rport") {
		t.Fatalf("%s: Via = %v, want %s:%d with rport", req.StartLine(), via, wantIP, wantPort)
	}
}

func assertNATProfileSource(t *testing.T, req *sip.Request, localPort int, expectLocalPort bool) {
	t.Helper()
	host, port, err := net.SplitHostPort(req.Source())
	if err != nil || host != natProfileLoopback || (expectLocalPort && port != strconv.Itoa(localPort)) {
		t.Fatalf("%s: received request from %q, want local listener IP (port %d when reused)", req.StartLine(), req.Source(), localPort)
	}
}

func assertNATProfileSDP(t *testing.T, msg interface {
	Body() []byte
	StartLine() string
}, wantMedia string) int {
	t.Helper()
	var s sdp.SessionDescription
	if err := s.Unmarshal(msg.Body()); err != nil {
		t.Fatalf("%s: invalid SDP: %v", msg.StartLine(), err)
	}
	if s.ConnectionInformation == nil || s.ConnectionInformation.Address == nil || s.ConnectionInformation.Address.Address != wantMedia {
		t.Fatalf("%s: SDP connection should advertise %s, got %s", msg.StartLine(), wantMedia, msg.Body())
	}
	if len(s.MediaDescriptions) != 1 || s.MediaDescriptions[0].MediaName.Port.Value <= 0 {
		t.Fatalf("%s: expected a real RTP port in SDP, got %s", msg.StartLine(), msg.Body())
	}
	return s.MediaDescriptions[0].MediaName.Port.Value
}

func receiveNATProfileMessage[T any](t *testing.T, ctx context.Context, queue <-chan T) T {
	t.Helper()
	select {
	case msg := <-queue:
		return msg
	case <-ctx.Done():
		t.Fatal(ctx.Err())
		var zero T
		return zero
	}
}
