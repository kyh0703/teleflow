package diago

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"github.com/gobwas/ws"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

type pairWire struct {
	*Engine
	phoneWireEvents
	ctx                context.Context
	primary, secondary *net.UDPConn
	audio              *net.UDPConn
	updates            chan map[string]any
	started            <-chan error
}

func (w *pairWire) Emit(name string, data map[string]any) {
	w.phoneWireEvents.Emit(name, data)
	if name == "scenario:registrar" {
		w.updates <- data
	}
}

func pairWireAsync(fn func() error) <-chan error {
	done := make(chan error, 1)
	go func() { done <- fn() }()
	return done
}

func startPairWire(t *testing.T, policy string, manual bool) *pairWire {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	w := &pairWire{
		Engine: NewEngine(nil), ctx: ctx, primary: prackWireSocket(t, ctx), secondary: prackWireSocket(t, ctx),
		updates: make(chan map[string]any, 64),
	}
	w.states = make(chan map[string]any, 32)
	w.im.nextPort = nextAvailableUDPPort(t)
	lines := phoneTestLines(w.primary, "200")
	cfg := lines["200"]
	cfg.Kind, cfg.RegistrationPolicy, cfg.ManualFailback = "phone", policy, manual
	cfg.SecondaryHost, cfg.SecondaryPort = "localhost", w.secondary.LocalAddr().(*net.UDPAddr).Port
	cfg.RegisterIntervalSeconds, cfg.SecondaryRegisterIntervalSeconds = 120, 90
	lines["200"] = cfg
	w.SetContext(ports.WithPhoneLines(ctx, lines, nil))
	w.SetEventEmitter(w)
	w.started = pairWireAsync(func() error { return w.StartScenario("phone") })
	t.Cleanup(func() {
		cancel()
		if w.IsRunning() {
			_ = w.StopScenario()
		}
	})
	return w
}

func (w *pairWire) ready(t *testing.T) {
	t.Helper()
	if err := <-w.started; err != nil {
		t.Fatal(err)
	}
	w.expect(t, w.ctx, "200", "ready", "", "")
}

func (w *pairWire) waitRegistrar(t *testing.T, role, status string, active bool) map[string]any {
	t.Helper()
	for {
		select {
		case update := <-w.updates:
			if update["role"] == role && update["status"] == status && update["active"] == active {
				return update
			}
		case <-w.ctx.Done():
			t.Fatalf("waiting for %s %s active=%t: %v", role, status, active, w.GetEventsByName("scenario:registrar"))
		}
	}
}

func (w *pairWire) dial(t *testing.T, pbx *net.UDPConn) string {
	t.Helper()
	if err := w.PhoneCommand("200", "dial", "600"); err != nil {
		t.Fatal(err)
	}
	invite, addr := readCorrelationWireRequest(t, pbx, sip.INVITE)
	id := invite.CallID().Value()
	w.expect(t, w.ctx, "200", "dialing", "600", id)
	if invite.Recipient.User != "600" || invite.From().Address.User != "200" || invite.From().Address.Host != invite.Recipient.Host || invite.Recipient.Port != pbx.LocalAddr().(*net.UDPAddr).Port {
		t.Fatalf("wrong INVITE routing: %v", invite)
	}
	answer := sip.NewResponseFromRequest(invite, 200, "OK", nil)
	answer.To().Params.Add("tag", "peer")
	answer.AppendHeader(&sip.ContactHeader{Address: invite.Recipient})
	answer.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	w.audio = prackWireSocket(t, w.ctx)
	answer.SetBody([]byte(strings.Replace(wsAudioSDP, "30200", strconv.Itoa(w.audio.LocalAddr().(*net.UDPAddr).Port), 1)))
	writePRACKWire(t, pbx, addr, answer)
	ack, _ := readCorrelationWireRequest(t, pbx, sip.ACK)
	if ack.CallID().Value() != id {
		t.Fatal("wrong ACK dialog")
	}
	w.expect(t, w.ctx, "200", "connected", "600", id)
	return id
}

func (w *pairWire) readAudio(t *testing.T) (string, rtp.Header) {
	t.Helper()
	var buf [1500]byte
	n, addr, err := w.audio.ReadFromUDP(buf[:])
	if err != nil {
		t.Fatal(err)
	}
	var packet rtp.Packet
	if err := packet.Unmarshal(buf[:n]); err != nil || packet.PayloadType != 0 || len(packet.Payload) != 160 {
		t.Fatalf("invalid PCMU: %v %v", packet.Header, err)
	}
	return addr.String(), packet.Header
}

func (w *pairWire) playAcrossSwitch(t *testing.T) func() {
	t.Helper()
	if err := w.PhoneCommand("200", "play", "builtin:hello-ko"); err != nil {
		t.Fatal(err)
	}
	source, first := w.readAudio(t)
	return func() {
		t.Helper()
		addr, next := w.readAudio(t)
		if addr != source || next.SSRC != first.SSRC || next.SequenceNumber != first.SequenceNumber+1 || next.Timestamp != first.Timestamp+160 {
			t.Fatalf("RTP changed during registration switch: %s %v to %s %v", source, first, addr, next)
		}
		if err := w.PhoneCommand("200", "stopAudio", ""); err != nil {
			t.Fatal(err)
		}
	}
}

func (w *pairWire) hangup(t *testing.T, pbx *net.UDPConn, id string) {
	t.Helper()
	done := pairWireAsync(func() error { return w.PhoneCommand("200", "hangup", "") })
	bye, addr := readCorrelationWireRequest(t, pbx, sip.BYE)
	if bye.CallID().Value() != id {
		t.Fatal("wrong BYE dialog")
	}
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(bye, 200, "OK", nil))
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	w.expect(t, w.ctx, "200", "ended", "600", id)
}

func unregisterPairWire(t *testing.T, pbx *net.UDPConn, reg *sip.Request) {
	t.Helper()
	req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	if req.GetHeader("Expires").Value() != "0" || req.CallID().Value() != reg.CallID().Value() || req.CSeq().SeqNo <= reg.CSeq().SeqNo || req.Contact().Address.String() != reg.Contact().Address.String() {
		t.Fatalf("wrong binding removed: %v", req)
	}
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
}

func TestRegistrarPairActiveActiveOnWire(t *testing.T) {
	w := startPairWire(t, "active-active", false)
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	if a.String() != b.String() || primary.Contact().Address.String() != secondary.Contact().Address.String() || primary.CallID().Value() == secondary.CallID().Value() || secondary.To().Address.Host != "localhost" || secondary.GetHeader("Expires").Value() != "90" || primary.GetHeader("Expires").Value() != "120" {
		t.Fatalf("expected independent registrations sharing one phone: %v %v", primary, secondary)
	}
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 200, "OK", nil))
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 200, "OK", nil))
	w.ready(t)
	for _, peer := range []*net.UDPConn{w.primary, w.secondary, w.primary} {
		id := w.dial(t, peer)
		w.hangup(t, peer, id)
	}
	if err := w.SelectPhoneRegistrar("200", false); err != nil {
		t.Fatal(err)
	}
	if target, err := w.im.ResolveOutboundNumber("200", "600"); err != nil || target != "sip:600@"+w.primary.LocalAddr().String() {
		t.Fatalf("manual primary selection did not reset the next route: %s, %v", target, err)
	}
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, primary)
	unregisterPairWire(t, w.secondary, secondary)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	sent, received := map[any]int{}, map[any]int{}
	for _, event := range w.GetEventsByName(EventActionLog) {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		if msg["method"] == "REGISTER" {
			if msg["direction"] == "sent" && msg["sourceAddr"] == a.String() {
				sent[msg["destinationAddr"]]++
			} else if msg["direction"] == "received" && msg["destinationAddr"] == a.String() {
				received[msg["sourceAddr"]]++
			}
		}
	}
	for _, peer := range []*net.UDPConn{w.primary, w.secondary} {
		if sent[peer.LocalAddr().String()] != 2 || received[peer.LocalAddr().String()] != 2 {
			t.Fatalf("missing actual REGISTER addresses: %v %v", sent, received)
		}
	}
}

func TestRegistrarPairManualFailbackAfterRenewalOnWire(t *testing.T) {
	w := startPairWire(t, "dual", true)
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	ok := sip.NewResponseFromRequest(primary, 200, "OK", nil)
	contact := primary.Contact().Clone()
	contact.Params.Add("expires", "1")
	ok.AppendHeader(contact)
	ok.AppendHeader(sip.NewHeader("Expires", "120"))
	writePRACKWire(t, w.primary, a, ok)
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 200, "OK", nil))
	w.ready(t)
	update := w.waitRegistrar(t, "primary", "registered", true)
	if update["expires"] != 1 || update["scenarioId"] != "phone" || update["policy"] != "dual" {
		t.Fatalf("wrong negotiated registration: %v", update)
	}
	renew, from := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	if renew.CallID().Value() != primary.CallID().Value() || renew.CSeq().SeqNo <= primary.CSeq().SeqNo || from.String() != a.String() {
		t.Fatalf("wrong refresh: %v", renew)
	}
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(renew, 403, "sensitive details", nil))
	update = w.waitRegistrar(t, "primary", "failed", false)
	if update["reason"] != "REGISTER 403" {
		t.Fatalf("unsafe or inaccurate reason: %v", update)
	}
	if err := w.SelectPhoneRegistrar("200", false); err == nil {
		t.Fatal("selected failed primary")
	}
	w.waitRegistrar(t, "secondary", "registered", true)
	recovered, _ := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(recovered, 200, "OK", nil))
	w.waitRegistrar(t, "primary", "registered", false)
	id := w.dial(t, w.secondary)
	if err := w.SelectPhoneRegistrar("200", false); err != nil {
		t.Fatal(err)
	}
	w.waitRegistrar(t, "primary", "registered", true)
	w.hangup(t, w.secondary, id)
	id = w.dial(t, w.primary)
	w.hangup(t, w.primary, id)
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, recovered)
	unregisterPairWire(t, w.secondary, secondary)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if err := w.SelectPhoneRegistrar("200", true); err == nil {
		t.Fatal("selected a stopped registrar")
	}
}

func TestRegistrarPairBothRefusedOnWire(t *testing.T) {
	w := startPairWire(t, "standby", false)
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 403, "Forbidden", nil))
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 503, "Unavailable", nil))
	err := <-w.started
	if err == nil || !strings.Contains(err.Error(), "403") || !strings.Contains(err.Error(), "503") || w.IsRunning() {
		t.Fatalf("startup must fail on both refusals: %v", err)
	}
	w.waitRegistrar(t, "primary", "failed", false)
	w.waitRegistrar(t, "secondary", "pending", false)
	w.waitRegistrar(t, "secondary", "failed", false)
}

func TestRegistrarPairStopWhileRegisteringOnWire(t *testing.T) {
	w := startPairWire(t, "dual", false)
	readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	if err := w.StopScenario(); err != nil {
		t.Fatal(err)
	}
	if err := <-w.started; !errors.Is(err, context.Canceled) || w.IsRunning() {
		t.Fatalf("registration survived cancellation: %v", err)
	}
	w.started = pairWireAsync(func() error { return w.StartScenario("second") })
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 200, "OK", nil))
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 200, "OK", nil))
	w.ready(t)
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, primary)
	unregisterPairWire(t, w.secondary, secondary)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestRegistrarPairProbeVerifiesReusedTLSOnWire(t *testing.T) {
	cert, key := writeSIPTLSFixture(t, nil)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	cfg := SipInstanceConfig{PBXTransport: "tls", TLSCertFile: cert, TLSKeyFile: key, TLSCAFile: cert, Codecs: []string{"PCMU"}}
	listener := newSIPTLSManagedInstance(t, cfg, ctx)
	dialer := newSIPTLSManagedInstance(t, cfg, nil)
	tx := func(host string) *managedRegisterTransaction {
		t.Helper()
		dialer.Config.PBXHost, dialer.Config.PBXPort = host, strconv.Itoa(listener.Port)
		recipient, opts, err := buildRegisterRecipient(dialer.Config)
		if err != nil {
			t.Fatal(err)
		}
		reg, err := newManagedRegisterTransaction(ctx, dialer, recipient, opts)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = reg.Close() })
		return reg
	}
	if err := tx("localhost").probe(ctx); err != nil {
		t.Fatalf("establish verified DNS connection: %v", err)
	}
	if err := tx("127.0.0.1").probe(ctx); !errors.As(err, new(x509.HostnameError)) {
		t.Fatalf("OPTIONS reused TLS connection without checking identity: %v", err)
	}
}

func TestRegistrarPairScenarioWSSOnWire(t *testing.T) {
	deadline := time.Now().Add(5 * time.Second)
	listener := func() *net.TCPListener {
		ln, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = ln.Close() })
		if err := ln.SetDeadline(deadline); err != nil {
			t.Fatal(err)
		}
		return ln
	}
	primary, secondary := listener(), listener()
	cert, key := newSIPTLSFixture(t)
	_, serverTLS, err := loadSIPTLSConfigs(SipInstanceConfig{TLSCertFile: cert, TLSKeyFile: key})
	if err != nil {
		t.Fatal(err)
	}
	config := map[string]any{
		"dn": "100", "register": true, "pbxHost": "127.0.0.1", "pbxPort": strconv.Itoa(primary.Addr().(*net.TCPAddr).Port),
		"pbxTransport": "WSS", "wsPath": "/shared", "codecs": []string{"PCMU"}, "tlsCertFile": cert, "tlsKeyFile": key, "tlsCaFile": cert,
		"registrationPolicy": "dual", "secondaryHost": "127.0.0.1", "secondaryPort": secondary.Addr().(*net.TCPAddr).Port,
	}
	eng, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
	scn, err := repo.CreateScenario(t.Context(), "default", "WSS failover")
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveScenario(t.Context(), scn.ID, wsClientFlow(t, config, false)); err != nil {
		t.Fatal(err)
	}
	started := pairWireAsync(func() error { return eng.StartScenario(scn.ID) })
	defer func() {
		if eng.IsRunning() {
			_ = eng.StopScenario()
		}
	}()
	accept := func(ln *net.TCPListener) wsWirePeer {
		conn, err := ln.Accept()
		if err != nil {
			select {
			case cause := <-started:
				t.Fatal(cause)
			default:
				t.Fatal(err)
			}
		}
		t.Cleanup(func() { _ = conn.Close() })
		if err := conn.SetDeadline(deadline); err != nil {
			t.Fatal(err)
		}
		stream := tls.Server(conn, serverTLS)
		upgrader := ws.Upgrader{
			Protocol: func(v []byte) bool { return string(v) == "sip" },
			OnRequest: func(path []byte) error {
				if string(path) != "/shared" {
					return errors.New("incorrect registration path")
				}
				return nil
			},
		}
		if hs, err := upgrader.Upgrade(stream); err != nil || hs.Protocol != "sip" {
			t.Fatalf("WSS upgrade: %v, %s", err, hs.Protocol)
		}
		return wsWirePeer{t: t, conn: stream, transport: "WSS", contact: "sips:200@" + ln.Addr().String() + ";transport=ws"}
	}
	first := accept(primary)
	reg := first.receive(sip.REGISTER, 0).(*sip.Request)
	first.send(sip.NewResponseFromRequest(reg, 503, "Unavailable", nil).String())
	backup := accept(secondary)
	other := backup.receive(sip.REGISTER, 0).(*sip.Request)
	if reg.Contact().Address.String() != other.Contact().Address.String() {
		t.Fatal("different WSS phones advertised")
	}
	backup.send(sip.NewResponseFromRequest(other, 200, "OK", nil).String())
	if err := <-started; err != nil {
		t.Fatal(err)
	}
	backup.call(false, other.Contact().Address.String())
	last := backup.receive(sip.REGISTER, 0).(*sip.Request)
	if last.CallID().Value() != other.CallID().Value() || last.GetHeader("Expires").Value() != "0" {
		t.Fatalf("wrong WSS binding cleanup: %v", last)
	}
	backup.send(sip.NewResponseFromRequest(last, 200, "OK", nil).String())
	if !waitForEvent(t, events, EventCompleted, time.Second) {
		t.Fatalf("scenario failure: %v", events.GetEventsByName(EventFailed))
	}
}

func TestRegistrarPairStandbyOnWire(t *testing.T) {
	w := startPairWire(t, "standby", false)
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 200, "OK", nil))
	w.ready(t)
	w.waitRegistrar(t, "secondary", "standby", false)
	id := w.dial(t, w.primary)
	probe, from := readCorrelationWireRequest(t, w.primary, sip.OPTIONS)
	checkAudio := w.playAcrossSwitch(t)
	writePRACKWire(t, w.primary, from, sip.NewResponseFromRequest(probe, 503, "Unavailable", nil))
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 200, "OK", nil))
	w.waitRegistrar(t, "secondary", "registered", true)
	checkAudio()
	w.hangup(t, w.primary, id)
	id = w.dial(t, w.secondary)
	probe, from = readCorrelationWireRequest(t, w.primary, sip.OPTIONS)
	writePRACKWire(t, w.primary, from, sip.NewResponseFromRequest(probe, 200, "OK", nil))
	recovery, from := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	checkAudio = w.playAcrossSwitch(t)
	writePRACKWire(t, w.primary, from, sip.NewResponseFromRequest(recovery, 200, "OK", nil))
	w.waitRegistrar(t, "primary", "registered", true)
	unregisterPairWire(t, w.secondary, secondary)
	checkAudio()
	w.hangup(t, w.secondary, id)
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, recovery)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}
