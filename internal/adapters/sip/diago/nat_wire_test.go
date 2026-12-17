package diago

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"strconv"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/diago/media"
	"github.com/emiago/sipgo"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
)

func TestNATTranslatedRegistrationAndMediaOnLoopback(t *testing.T) {
	requireUDPNetworking(t)
	for _, tc := range []struct {
		name    string
		foreign bool
		flat    bool
		guarded bool
	}{
		{name: "two-way audio"},
		{name: "inbound leg receives only off-SDP audio", foreign: true},
		{name: "flat UDP without address translation and with two-way audio", flat: true},
		{name: "guarded symmetric RTP on both legs", guarded: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(ports.WithNATChecks(ports.WithLinkMarkers(t.Context())), 4*time.Second)
			defer cancel()
			local := netip.MustParseAddr("127.0.0.1")
			inside, outside := newNATLoopbackSocket(t), newNATLoopbackSocket(t)
			pbxPort := nextAvailableUDPPort(t)
			pbxEndpoint := netip.AddrPortFrom(local, uint16(pbxPort))
			engine, events := NewEngine(nil), &TestEventEmitter{}
			engine.SetContext(ctx)
			engine.SetEventEmitter(events)
			defer func() { _ = engine.im.Cleanup() }()
			caller := SipInstanceConfig{ID: "caller", DN: "1001", PBXHost: local.String(), PBXPort: strconv.Itoa(pbxPort), PBXTransport: "UDP", Codecs: []string{"PCMU"}, NATSymmetricRTP: tc.guarded}
			receiver := caller
			receiver.ID, receiver.DN, receiver.Register = "receiver", "4200", true
			if !tc.flat {
				receiver.PBXPort = strconv.Itoa(inside.LocalAddr().(*net.UDPAddr).Port)
			}
			graph := &ExecutionGraph{Instances: map[string]*InstanceChain{
				caller.ID: {Config: caller}, receiver.ID: {Config: receiver},
			}}
			if err := engine.im.CreateInstances(graph); err != nil {
				t.Fatal(err)
			}
			if err := engine.im.StartServing(ctx); err != nil {
				t.Fatal(err)
			}
			inst, err := engine.im.GetInstance(receiver.ID)
			if err != nil {
				t.Fatal(err)
			}
			receiverEndpoint := netip.AddrPortFrom(local, uint16(inst.Port))
			if !tc.flat {
				startNATLoopbackRelay(t, inside, outside, receiverEndpoint, pbxEndpoint)
			}

			pbxUA := newSIPInfoTestUA(t)
			server, err := sipgo.NewServer(pbxUA)
			if err != nil {
				t.Fatal(err)
			}
			pbx := diago.NewDiago(pbxUA, diago.WithServer(server), diago.WithTransport(diago.Transport{
				Transport: "udp", BindHost: local.String(), BindPort: pbxPort, ExternalHost: local.String(), ExternalPort: pbxPort,
			}))
			binding := make(chan string, 1)
			observed := make(chan string, 1)
			server.OnRegister(func(req *sip.Request, tx sip.ServerTransaction) {
				if req.To().Address.User != receiver.DN || req.Contact() == nil {
					_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusBadRequest, "Expected receiver Contact", nil))
					return
				}
				if headerValue(req.GetHeader("Expires")) != "0" {
					destination := req.Source()
					if tc.flat {
						destination = req.Contact().Address.HostPort()
					}
					select {
					case observed <- req.Source():
					default:
					}
					select {
					case binding <- destination:
					default:
					}
				}
				_ = tx.Respond(sip.NewResponseFromRequest(req, sip.StatusOK, "OK", nil))
			})
			bridged := make(chan natWireMedia, 1)
			if err := pbx.ServeBackground(ctx, func(in *diago.DialogServerSession) {
				select {
				case source := <-binding:
					forwardNATLoopbackCall(ctx, pbx, in, source, bridged)
				case <-ctx.Done():
				}
			}); err != nil {
				t.Fatal(err)
			}
			if _, err := engine.im.StartRegistration(ctx, receiver.ID, false); err != nil {
				t.Fatal(err)
			}
			mapped := outside.LocalAddr().(*net.UDPAddr).AddrPort()
			if tc.flat {
				select {
				case source := <-observed:
					mapped = netip.MustParseAddrPort(source)
				case <-ctx.Done():
					t.Fatal(ctx.Err())
				}
			}
			if (mapped == receiverEndpoint) != tc.flat {
				t.Fatalf("unexpected mapping for flat=%t: listening=%s mapped=%s", tc.flat, receiverEndpoint, mapped)
			}
			assertNATWireRegistration(t, events, receiver.ID, receiverEndpoint, mapped, pbxEndpoint)

			ex := NewExecutor(engine, engine.im)
			defer ex.sessions.CloseAll()
			node := &GraphNode{ID: "nat-window", Number: receiver.DN, Data: map[string]any{"measureRtp": true}}
			if err := ex.executeMakeCall(ctx, caller.ID, node); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeIncoming(ctx, receiver.ID, node, 4*time.Second); err != nil {
				t.Fatal(err)
			}
			if err := ex.executeAnswer(ctx, receiver.ID, node); err != nil {
				t.Fatal(err)
			}
			var peer natWireMedia
			select {
			case peer = <-bridged:
				if peer.err != nil {
					t.Fatal(peer.err)
				}
			case <-ctx.Done():
				t.Fatal(ctx.Err())
			}
			for _, id := range []string{caller.ID, receiver.ID} {
				if err := ex.executeConnected(ctx, id, node, 4*time.Second); err != nil {
					t.Fatal(err)
				}
			}
			foreignSource := ""
			var foreign *net.UDPConn
			if tc.foreign {
				foreign = newNATLoopbackSocket(t)
				foreignSource = foreign.LocalAddr().String()
			}
			legs := []struct {
				id, direction string
				peer          *diago.DialogMedia
				foreign       *net.UDPConn
			}{
				{caller.ID, "sent", peer.caller, nil},
				{receiver.ID, "received", peer.receiver, foreign},
			}
			for i, leg := range legs {
				if tc.guarded {
					leg.foreign = newNATLoopbackSocket(t)
					legs[i].foreign = leg.foreign
				}
				sent := sendDuringConnectedMeasurement(t, func() error {
					if leg.foreign == nil {
						return writeConnectedTestRTP(leg.peer, []byte{0x01, 0x02, 0x03})
					}
					if tc.guarded {
						return writeNATWireRTP(leg.foreign, &leg.peer.MediaSession().Raddr, 5)
					}
					return writeNATForeignRTP(leg.foreign, &leg.peer.MediaSession().Raddr)
				})
				if err := ex.executeTimeout(ctx, leg.id, node, 100*time.Millisecond); err != nil {
					t.Fatal(err)
				}
				sent()
				if tc.guarded {
					_, m := ex.sessions.dialogWithMedia(leg.id, callIDOrDefault(node))
					assertNATWireRTPTarget(t, m, leg.foreign)
				}
			}
			observations := events.GetEventsByName(ports.EventRTPQuality)
			if len(observations) != 2 {
				t.Fatalf("expected measurements on both linked legs, got %#v", observations)
			}
			for i, leg := range legs {
				data := observations[i].Data
				dialog, _ := ex.sessions.dialogWithMedia(leg.id, callIDOrDefault(node))
				session := dialog.DialogSIP()
				fromTag, _ := session.InviteRequest.From().Params.Get("tag")
				toTag, _ := session.InviteResponse.To().Params.Get("tag")
				if data["instanceId"] != leg.id || data["sipLegDirection"] != leg.direction ||
					data["sipCallId"] != session.InviteRequest.CallID().Value() || data["sipFromTag"] != fromTag || data["sipToTag"] != toTag {
					t.Fatalf("measurement was not bound to the confirmed %s dialog: %#v", leg.id, data)
				}
				wantTrace := ports.NATMediaTrace{ExpectedSource: leg.peer.MediaSession().Laddr.String()}
				wantAudio := ports.ConnectedAudioSample{G711: true, AudioPackets: 3, NonSilentPackets: 3}
				if leg.id == receiver.ID && tc.foreign {
					wantTrace.UnexpectedSource, wantTrace.UnexpectedPackets = foreignSource, 3
					wantAudio = ports.ConnectedAudioSample{G711: true}
				}
				if tc.guarded {
					wantTrace = ports.NATMediaTrace{
						ExpectedSource:    leg.foreign.LocalAddr().String(),
						UnexpectedSource:  leg.foreign.LocalAddr().String(),
						UnexpectedPackets: 2,
					}
				}
				if got, ok := data["natMedia"].(ports.NATMediaTrace); !ok || got != wantTrace {
					t.Fatalf("%s RTP trace = %#v, want %+v", leg.id, data["natMedia"], wantTrace)
				}
				if got, ok := data["connectedAudio"].(ports.ConnectedAudioSample); !ok || got != wantAudio {
					t.Fatalf("%s RTP audio = %#v, want %+v", leg.id, data["connectedAudio"], wantAudio)
				}
			}
			rule, err := sipcheck.Parse("LINK caller -> receiver BY TOKEN TO 4200 NAT")
			if err != nil {
				t.Fatal(err)
			}
			tracker := sipcheck.NewTracker([]sipcheck.Expectation{rule}, false)
			for _, event := range events.GetEvents() {
				tracker.Observe(event.Data)
			}
			report := tracker.Finish("completed", "", nil)
			wantPass := !tc.flat && !tc.foreign
			if report.Passed != wantPass || len(report.CallChecks) != 1 || len(report.CallChecks[0].NATs) != 1 {
				t.Fatalf("expected one NAT check (pass=%t), got %+v", wantPass, report.CallChecks)
			}
			evidence := report.CallChecks[0].NATs[0]
			if evidence.Registration == nil {
				t.Fatalf("missing registration evidence: %+v", evidence)
			}
			localSource, err := netip.ParseAddrPort(evidence.Registration.LocalSocket)
			if err != nil || (localSource.Port() == mapped.Port()) != tc.flat {
				t.Fatalf("local REGISTER port must equal the observed source only without translation: local=%q, registrar=%s", evidence.Registration.LocalSocket, mapped)
			}
			wantStatus := "passed"
			if tc.foreign {
				wantStatus = "audio-failed"
			}
			if tc.flat {
				if evidence.Status != "translation-unproven" || evidence.Registration.Status != "unchanged" ||
					evidence.Registration.SentBy != evidence.Registration.Mapped {
					t.Fatalf("flat network must not prove translation: %+v", evidence.Registration)
				}
			} else {
				if tc.guarded {
					foreignSource = legs[1].foreign.LocalAddr().String()
				}
				if evidence.Status != wantStatus || evidence.Registration.Status != "translated" ||
					evidence.Registration.SentBy != receiverEndpoint.String() || evidence.Registration.Mapped != mapped.String() ||
					evidence.OutboundCallID != observations[0].Data["sipCallId"] || evidence.InboundCallID != observations[1].Data["sipCallId"] ||
					evidence.InboundMedia == nil || evidence.InboundMedia.UnexpectedSource != foreignSource {
					t.Fatalf("NAT evidence did not retain the exact linked wire results (want %s): %+v", wantStatus, evidence)
				}
			}
			for _, leg := range legs {
				if err := ex.executeRelease(ctx, leg.id, node); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

type natWireMedia struct {
	caller, receiver *diago.DialogMedia
	err              error
}

func forwardNATLoopbackCall(ctx context.Context, pbx *diago.Diago, in *diago.DialogServerSession, binding string, done chan<- natWireMedia) {
	mapped, err := netip.ParseAddrPort(binding)
	if err != nil {
		done <- natWireMedia{err: fmt.Errorf("parse received REGISTER source: %w", err)}
		return
	}
	out, err := pbx.NewDialog(sip.Uri{Scheme: "sip", User: in.InviteRequest.Recipient.User, Host: mapped.Addr().String(), Port: int(mapped.Port())}, diago.NewDialogOptions{Transport: "udp"})
	if err != nil {
		done <- natWireMedia{err: err}
		return
	}
	defer out.Close()
	var opts diago.InviteClientOptions
	opts.WithCaller("", in.FromUser(), "127.0.0.1")
	for _, header := range in.InviteRequest.GetHeaders(wireCorrelationHeader) {
		opts.Headers = append(opts.Headers, sip.HeaderClone(header))
	}
	receiver, err := out.Invite(ctx, opts)
	if err != nil {
		done <- natWireMedia{err: fmt.Errorf("INVITE through mapped endpoint: %w", err)}
		return
	}
	if err := out.Ack(ctx); err != nil {
		done <- natWireMedia{err: fmt.Errorf("ACK receiver: %w", err)}
		return
	}
	caller, err := in.Answer(diago.AnswerOptions{Codecs: []media.Codec{media.CodecAudioUlaw}})
	done <- natWireMedia{caller: caller, receiver: receiver, err: err}
	if err == nil {
		<-ctx.Done()
	}
}

func assertNATWireRegistration(t *testing.T, events *TestEventEmitter, instance string, inside, mapped, registrar netip.AddrPort) {
	t.Helper()
	if mapped == registrar {
		t.Fatalf("registration source %s must not match the registrar", mapped)
	}
	wantSent := ports.NATRegisterTrace{Contact: "sip:4200@" + inside.String(), SentBy: inside.String()}
	wantReceived := ports.NATRegisterTrace{Mapped: mapped.String()}
	type registration struct {
		callID string
		cseq   uint32
		branch string
	}
	sent := make(map[registration]bool)
	var received []registration
	for _, event := range events.GetEventsByName(EventActionLog) {
		detail, _ := event.Data["sipMessage"].(map[string]any)
		if event.Data["instanceId"] != instance || detail["method"] != "REGISTER" {
			continue
		}
		id, _ := detail["callId"].(string)
		cseq, _ := detail["cseq"].(uint32)
		branch, _ := detail["branch"].(string)
		if id == "" || cseq == 0 || branch == "" {
			t.Fatalf("REGISTER evidence has no transaction identity: %#v", detail)
		}
		key := registration{id, cseq, branch}
		trace, ok := detail["natRegister"].(ports.NATRegisterTrace)
		if !ok {
			continue
		}
		switch {
		case detail["direction"] == "sent" && detail["messageType"] == "request":
			trace.LocalSocket = ""
			if trace != wantSent {
				t.Fatalf("REGISTER request evidence = %#v, want %+v", detail["natRegister"], wantSent)
			}
			sent[key] = true
		case detail["direction"] == "received" && detail["responseCode"] == sip.StatusOK:
			if trace != wantReceived {
				t.Fatalf("REGISTER response evidence = %#v, want %+v", detail["natRegister"], wantReceived)
			}
			received = append(received, key)
		}
	}
	if len(received) == 0 {
		t.Fatal("no successful REGISTER through the translated socket")
	}
	for _, key := range received {
		if !sent[key] {
			t.Fatalf("REGISTER response had no matching sent transaction: %+v", key)
		}
	}
}

func newNATLoopbackSocket(t *testing.T) *net.UDPConn {
	t.Helper()
	socket, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = socket.Close() })
	return socket
}

func startNATLoopbackRelay(t *testing.T, inside, outside *net.UDPConn, receiver, pbx netip.AddrPort) {
	t.Helper()
	done := make(chan error, 2)
	relay := func(from, to *net.UDPConn, target netip.AddrPort) {
		var buf [8192]byte
		for {
			n, _, err := from.ReadFromUDPAddrPort(buf[:])
			if err == nil {
				_, err = to.WriteToUDPAddrPort(buf[:n], target)
			}
			if err != nil {
				done <- err
				return
			}
		}
	}
	go relay(inside, outside, pbx)
	go relay(outside, inside, receiver)
	t.Cleanup(func() {
		_ = inside.Close()
		_ = outside.Close()
		for range 2 {
			if err := <-done; !errors.Is(err, net.ErrClosed) {
				t.Errorf("loopback relay stopped: %v", err)
			}
		}
	})
}

func writeNATForeignRTP(socket *net.UDPConn, target *net.UDPAddr) error {
	return writeNATWireRTP(socket, target, 3)
}

func writeNATWireRTP(socket *net.UDPConn, target *net.UDPAddr, count int) error {
	for seq := range count {
		packet := earlyMediaTestPacket(0, uint16(seq+1), 0x01)
		wire, err := packet.Marshal()
		if err != nil {
			return err
		}
		if _, err := socket.WriteToUDP(wire, target); err != nil {
			return err
		}
	}
	return nil
}

func assertNATWireRTPTarget(t *testing.T, m *diago.DialogMedia, target *net.UDPConn) {
	t.Helper()
	probe := []byte("return RTP route")
	if _, err := m.MediaSession().WriteRTPRaw(probe); err != nil {
		t.Fatal(err)
	}
	if err := target.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	var buf [32]byte
	n, _, err := target.ReadFromUDP(buf[:])
	if err != nil || string(buf[:n]) != string(probe) {
		t.Fatalf("return RTP did not reach %s: got %q, err %v", target.LocalAddr(), buf[:n], err)
	}
}
