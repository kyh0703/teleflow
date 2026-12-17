package diago

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/netip"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func TestAsteriskIncomingAcrossLinuxNAT(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_LINUX_NAT") != "1" {
		t.Skip("run with task test:sip:nat:incoming")
	}
	auto := os.Getenv("TELEFLOW_TEST_NAT_REBIND_AUTO") == "1"
	disconnect := os.Getenv("TELEFLOW_TEST_NAT_TLS_DISCONNECT") == "1"
	client := sipNATPrivateAddr(t, "TELEFLOW_NAT_CLIENT_IP")
	pbx := sipNATPrivateAddr(t, "TELEFLOW_NAT_PBX_IP")
	wan := sipNATPrivateAddr(t, "TELEFLOW_NAT_WAN_IP")
	if client == pbx || client == wan || pbx == wan {
		t.Fatal("client, PBX and WAN NAT addresses must be distinct")
	}

	for _, tc := range []struct {
		transport, dn, pbxPort string
		localPort, publicPort  int
	}{
		{"udp", "1000", "5060", 15060, 26060},
		{"tls", "9900", "5061", 15061, 26061},
	} {
		if disconnect && tc.transport != "tls" {
			continue
		}
		t.Run(tc.transport, func(t *testing.T) {
			const receiver = "receiver"
			secure := tc.transport == "tls"
			advertised := netip.AddrPortFrom(wan, uint16(tc.publicPort))
			config := SipInstanceConfig{
				ID: receiver, DN: tc.dn, Register: true, Codecs: []string{"PCMU"},
				PBXHost: pbx.String(), PBXPort: tc.pbxPort, PBXTransport: tc.transport,
				UseCustomLocalEndpoint: true, LocalIP: client.String(), LocalPort: tc.localPort,
				NATBindIP: client.String(), NATSIPIP: wan.String(), NATSIPPort: tc.publicPort,
				NATMediaIP: wan.String(), NATSymmetricRTP: true,
			}
			if secure {
				config.TLSCertFile, config.TLSKeyFile = "/tmp/nat-caller-tls/cert.pem", "/tmp/nat-caller-tls/key.pem"
				config.TLSCAFile, config.TLSServerName = "/tmp/echo-tls/cert.pem", "localhost"
				config.SRTP = true
			}
			timeout := 9 * time.Second
			if auto {
				timeout = 20 * time.Second
			}
			var registerContacts *sync.Map
			if disconnect {
				config.RegisterIntervalSeconds = 6
				timeout = 24 * time.Second
				registerContacts = new(sync.Map)
			}
			ctx, cancel := context.WithTimeout(ports.WithNATChecks(t.Context()), timeout)
			defer cancel()
			engine, events := NewEngine(nil), &TestEventEmitter{}
			engine.SetContext(ctx)
			engine.SetEventEmitter(events)
			advertisedRegister := observeIncomingNATContact(engine, receiver, tc.dn, tc.transport, advertised, registerContacts)
			ex := NewExecutor(engine, engine.im)
			defer func() {
				ex.sessions.CloseAll()
				if err := engine.im.Cleanup(); err != nil {
					t.Errorf("unregister and close NAT receiver: %v", err)
				}
			}()
			if err := engine.im.CreateInstances(&ExecutionGraph{Instances: map[string]*InstanceChain{receiver: {Config: config}}}); err != nil {
				t.Fatal(err)
			}
			if err := engine.im.StartServing(ctx); err != nil {
				t.Fatal(err)
			}
			registerErrors, err := engine.im.StartRegistration(ctx, receiver, disconnect)
			if err != nil {
				t.Fatalf("REGISTER through NAT: %v", err)
			}
			if !advertisedRegister.Load() {
				t.Fatalf("REGISTER did not advertise %s Contact for %s", tc.transport, advertised)
			}
			res := sipNATEchoResult{Transport: tc.transport, ClientIP: client.String(), PBXIP: pbx.String(),
				AdvertisedSIP: advertised.String(), AdvertisedRTP: wan.String(), SRTP: secure}
			if !secure {
				mapped := netip.AddrPortFrom(wan, 25060)
				requireNATMappedUDPRegister(t, events, mapped)
				res.RegisterMapped = mapped.String()
			}

			fmt.Printf("SIP_NAT_AWAITING %s\n", tc.transport)
			call := acceptIncomingNATCall(t, ctx, ex, config, "", 0)
			session := call.media.RTPSession().Sess
			res.LocalRTPPort, res.RemoteRTPPort = session.Laddr.Port, session.Raddr.Port
			res.WarmupEchoFrames, res.EchoFrames = sampleNATCall(t, ctx, call, secure, 310)
			if disconnect {
				result := probeAsteriskNATTLSDisconnect(t, ctx, ex, events, config, call, registerContacts, registerErrors)
				res.TLSDisconnect = &result
			} else {
				if auto {
					result := probeAsteriskNATRebind(t, ctx, ex, events, call.media, receiver, tc.transport)
					res.Rebind = &result
				}
				releaseIncomingNATCall(t, ctx, ex, events, config, call, "")
			}
			encoded, err := json.Marshal(res)
			if err != nil {
				t.Fatal(err)
			}
			fmt.Printf("SIP_NAT_RESULT %s\n", encoded)
		})
	}
}

type natDialogCall struct {
	node       *GraphNode
	dialog     diago.DialogSession
	media      *diago.DialogMedia
	callID     string
	sourcePort uint16
}

func acceptIncomingNATCall(t *testing.T, ctx context.Context, ex *Executor, config SipInstanceConfig, previousCallID string, proxyPort uint16) natDialogCall {
	t.Helper()
	node := &GraphNode{AnswerTrigger: "immediate"}
	if previousCallID != "" {
		node.CallID = "after-tls-disconnect"
	}
	if err := ex.executeIncoming(ctx, config.ID, node, 5*time.Second); err != nil {
		t.Fatalf("waiting for PBX INVITE through DNAT: %v", err)
	}
	dialog, exists := ex.sessions.GetDialog(config.ID, callIDOrDefault(node))
	if !exists {
		t.Fatal("no stored dialog for inbound INVITE")
	}
	wire := dialog.DialogSIP()
	invite := wire.InviteRequest
	source, err := netip.ParseAddrPort(invite.Source())
	secure := config.PBXTransport == "tls"
	validSourcePort := secure || source.Port() == 5062
	if proxyPort != 0 {
		via := invite.Via()
		validSourcePort = via != nil && via.Host == config.PBXHost && via.Port == int(proxyPort)
	}
	if err != nil || source.Addr().String() != config.PBXHost || source.Port() == 0 ||
		!strings.EqualFold(invite.Transport(), config.PBXTransport) || !validSourcePort ||
		invite.Recipient.Host != config.NATSIPIP || invite.Recipient.Port != config.NATSIPPort || invite.Recipient.User != config.DN {
		if proxyPort != 0 {
			t.Fatalf("WAN IP change proxy fresh incoming: source_port=%d source_host_ok=%t destination_port=%d destination_host_ok=%t user_ok=%t transport_ok=%t",
				source.Port(), source.Addr().String() == config.PBXHost, invite.Recipient.Port, invite.Recipient.Host == config.NATSIPIP,
				invite.Recipient.User == config.DN, strings.EqualFold(invite.Transport(), config.PBXTransport))
		}
		t.Fatalf("PBX INVITE did not target the registered DNAT address: source=%q transport=%s recipient=%s:%d",
			invite.Source(), invite.Transport(), invite.Recipient.Host, invite.Recipient.Port)
	}
	if invite.CallID() == nil || invite.CallID().Value() == "" {
		t.Fatal("inbound call has no SIP Call-ID")
	}
	callID := invite.CallID().Value()
	if callID == previousCallID {
		t.Fatal("TLS disconnect new incoming: INVITE reused the original Call-ID")
	}
	if secure {
		if err := requireSDESSRTP(invite); err != nil {
			t.Fatalf("PBX INVITE did not offer SDES-SRTP: %v", err)
		}
	}
	states := wire.StateRead()
	if err := ex.executeAnswer(ctx, config.ID, node); err != nil {
		t.Fatalf("answer inbound call: %v", err)
	}
	waitForInboundNATACK(t, ctx, wire.LoadState(), states)
	m := ex.sessions.dialogMedia(config.ID, callIDOrDefault(node))
	if m == nil {
		t.Fatal("no negotiated media after inbound ACK")
	}
	session := m.RTPSession().Sess
	if session.Laddr.AddrPort().Addr().Unmap().String() != config.LocalIP ||
		session.Raddr.AddrPort().Addr().Unmap().String() != config.PBXHost || session.Raddr.Port < 10000 || session.Raddr.Port > 10099 {
		t.Fatalf("RTP sockets don't belong to the isolated endpoints: local=%s remote=%s", &session.Laddr, &session.Raddr)
	}
	return natDialogCall{node: node, dialog: dialog, media: m, callID: callID, sourcePort: source.Port()}
}

func sampleNATCall(t *testing.T, ctx context.Context, call natDialogCall, secure bool, startHz float64) (warmup, echo int) {
	t.Helper()
	warmup = warmUpNATAsteriskEcho(t, ctx, call.media)
	path, want := writeAsteriskEchoSignal(t, startHz)
	echo = measureAsteriskEcho(t, ctx, call.media, path, want, secure)
	session := call.media.RTPSession().Sess
	from, ok := session.ReadRTPFromAddr.(*net.UDPAddr)
	if !ok || !from.IP.Equal(session.Raddr.IP) || from.Port != session.Raddr.Port {
		t.Fatalf("call echo did not return from the PBX RTP endpoint: got %v, want %s", session.ReadRTPFromAddr, &session.Raddr)
	}
	return warmup, echo
}

func releaseIncomingNATCall(t *testing.T, ctx context.Context, ex *Executor, events *TestEventEmitter, config SipInstanceConfig, call natDialogCall, phase string) {
	t.Helper()
	var byeWireOffset int
	if phase != "" {
		byeWireOffset = natEventOffset(events)
	}
	if err := ex.executeRelease(ctx, config.ID, call.node); err != nil {
		if phase != "" {
			t.Fatalf("%s: inbound BYE failed", phase)
		}
		t.Fatalf("BYE inbound call: %v", err)
	}
	requireIncomingNATLifecycle(t, events, call.callID, config.NATSIPIP, config.PBXTransport == "tls", phase, byeWireOffset)
}

func waitForInboundNATACK(t *testing.T, ctx context.Context, state sip.DialogState, states <-chan sip.DialogState) {
	t.Helper()
	for state != sip.DialogStateConfirmed {
		if state == sip.DialogStateEnded {
			t.Fatal("inbound dialog ended before remote ACK")
		}
		select {
		case state = <-states:
		case <-ctx.Done():
			t.Fatalf("waiting for remote ACK: %v", ctx.Err())
		}
	}
}

func observeIncomingNATContact(engine *Engine, receiver, dn, transport string, advertised netip.AddrPort, registerContacts *sync.Map) *atomic.Bool {
	matched := new(atomic.Bool)
	var contactTransport string
	if transport == "tls" {
		contactTransport = transport
	}
	engine.im.SetSIPTraceHandler(func(observed time.Time, instanceID, direction string, msg sip.Message, wire sipTraceWire) {
		if instanceID == receiver && direction == "sent" {
			if req, ok := msg.(*sip.Request); ok && req.Method == sip.REGISTER && req.Contact() != nil {
				uri := req.Contact().Address
				if uri.User == dn && uri.Host == advertised.Addr().String() && uri.Port == int(advertised.Port()) &&
					uri.IsEncrypted() == (transport == "tls") {
					matched.Store(true)
					if registerContacts != nil && req.To() != nil && req.To().Address.User == dn &&
						strings.EqualFold(req.Transport(), transport) && strings.EqualFold(uri.UriParams.GetOr("transport", ""), contactTransport) &&
						req.CallID() != nil && req.CSeq() != nil {
						registerContacts.Store(natRegisterKey{callID: req.CallID().Value(), cseq: req.CSeq().SeqNo}, true)
					}
				}
			}
		}
		engine.emitTracedSIPMessage(observed, instanceID, direction, msg, wire)
	})
	return matched
}

func requireIncomingNATLifecycle(t *testing.T, events *TestEventEmitter, sipCallID, wan string, secure bool, phase string, byeWireOffset int) {
	t.Helper()
	wireEvents := events.GetEvents()
	var byeCSeq uint32
	for _, step := range []struct {
		method, direction string
		code              int
	}{
		{"INVITE", "received", 0}, {"INVITE", "sent", 200}, {"ACK", "received", 0},
		{"BYE", "sent", 0}, {"BYE", "received", 200},
	} {
		found := false
		for i, event := range wireEvents {
			if event.Name != EventActionLog {
				continue
			}
			msg, _ := event.Data["sipMessage"].(map[string]any)
			if event.Data["source"] != "sip" || msg["callId"] != sipCallID || msg["method"] != step.method || msg["direction"] != step.direction {
				continue
			}
			if (step.code == 0 && msg["messageType"] != "request") || (step.code != 0 && msg["responseCode"] != step.code) {
				continue
			}
			if phase != "" && step.method == "BYE" {
				seq, ok := msg["cseq"].(uint32)
				if i < byeWireOffset || !ok || (step.direction == "received" && seq != byeCSeq) {
					continue
				}
				byeCSeq = seq
			}
			if secure {
				requireAsteriskTLSTrace(t, msg, step.method == "INVITE")
			}
			if step.method == "INVITE" && step.direction == "sent" {
				raw, _ := msg["raw"].(string)
				if !strings.Contains(raw, "\r\nc=IN IP4 "+wan+"\r\n") {
					t.Fatalf("inbound answer did not advertise NAT WAN media address %s", wan)
				}
			}
			found = true
			break
		}
		if !found {
			if phase != "" {
				t.Fatalf("%s: missing inbound call wire event %s %s %d", phase, step.direction, step.method, step.code)
			}
			t.Fatalf("missing inbound call wire event: %s %s %d", step.direction, step.method, step.code)
		}
	}
}
