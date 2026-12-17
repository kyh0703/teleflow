package diago

import (
	"context"
	"errors"
	"net"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"
	"github.com/pion/rtp"

	"teleflow/internal/core/execution/ports"
)

func phoneTestLines(pbx *net.UDPConn, numbers ...string) map[string]SipInstanceConfig {
	lines := make(map[string]SipInstanceConfig, len(numbers))
	for _, dn := range numbers {
		lines[dn] = SipInstanceConfig{
			DN: dn, Register: true, Codecs: []string{"PCMU"},
			PBXHost: "127.0.0.1", PBXPort: strconv.Itoa(pbx.LocalAddr().(*net.UDPAddr).Port), PBXTransport: "udp",
		}
	}
	return lines
}

func TestPhoneRegistrationDenied(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	engine, _, events := newTestEngine(t, nextAvailableUDPPort(t))
	pbx := prackWireSocket(t, ctx)
	engine.SetContext(ports.WithPhoneLines(ctx, phoneTestLines(pbx, "200"), nil))
	answered := serveSingleRegisterResponse(pbx, 403, "Forbidden")
	err := engine.StartScenario("operator-phone")
	var denied *diago.RegisterResponseError
	if !errors.As(err, &denied) || denied.RegisterRes.StatusCode != 403 || engine.IsRunning() {
		t.Fatalf("expected PBX registration refusal, got %v", err)
	}
	if err := <-answered; err != nil {
		t.Fatal(err)
	}
	states := events.GetEventsByName("scenario:phone-state")
	if len(states) != 1 || states[0].Data["instanceId"] != "200" || states[0].Data["phase"] != "error" || states[0].Data["error"] == "" || len(events.GetEventsByName(EventStarted)) != 0 {
		t.Fatalf("registration refusal must fail the line before startup: %v", states)
	}
}

type phoneWireEvents struct {
	TestEventEmitter
	states chan map[string]any
	finals chan string
}

func (e *phoneWireEvents) Emit(name string, data map[string]any) {
	e.TestEventEmitter.Emit(name, data)
	if name == "scenario:phone-state" {
		e.states <- data
	}
	if e.finals != nil && name == ports.EventRTPTraffic && data["final"] == true {
		e.finals <- data["sipCallId"].(string)
	}
}

func (e *phoneWireEvents) expect(t *testing.T, ctx context.Context, id, phase, peer, sipID string) {
	t.Helper()
	select {
	case s := <-e.states:
		if s["instanceId"] != id || s["phase"] != phase || s["peer"] != peer || s["sipCallId"] != sipID || s["error"] != "" {
			t.Fatalf("expected line %s %s peer %s SIP %s, got %v", id, phase, peer, sipID, s)
		}
	case <-ctx.Done():
		t.Fatalf("waiting for line %s to become %s: %v", id, phase, ctx.Err())
	}
}

func TestPhoneLinesOnWire(t *testing.T) {
	requireUDPNetworking(t)
	t.Setenv("HOME", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	t.Setenv("AppData", t.TempDir())
	ctx, cancel := context.WithTimeout(t.Context(), 6*time.Second)
	defer cancel()
	pbx, audio := prackWireSocket(t, ctx), prackWireSocket(t, ctx)
	sdp := strings.Replace(wsAudioSDP, "30200", strconv.Itoa(audio.LocalAddr().(*net.UDPAddr).Port), 1)
	lines := phoneTestLines(pbx, "200", "201")
	engine := NewEngine(nil)
	engine.im.nextPort = nextAvailableUDPPort(t)
	engine.SetContext(ports.WithPhoneLines(ctx, lines, map[string]bool{"201": true}))
	events := &phoneWireEvents{states: make(chan map[string]any, 32), finals: make(chan string, 8)}
	engine.SetEventEmitter(events)
	defer func() {
		if engine.IsRunning() {
			_ = engine.StopScenario()
		}
	}()
	async := func(fn func() error) <-chan error {
		result := make(chan error, 1)
		go func() { result <- fn() }()
		return result
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	start := async(func() error { return engine.StartScenario("operator-phone") })
	contacts := make(map[string]*net.UDPAddr)
	for range lines {
		req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		contacts[req.To().Address.User] = addr
		writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
	}
	check(<-start)
	if contacts["200"] == nil || contacts["201"] == nil || contacts["200"].Port == contacts["201"].Port {
		t.Fatalf("expected distinct registered lines: %v", contacts)
	}
	ready := make(map[any]bool)
	for range lines {
		select {
		case event := <-events.states:
			ready[event["instanceId"]] = event["phase"] == "ready"
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	if !ready["200"] || !ready["201"] || len(events.GetEventsByName(EventStarted)) != 1 {
		t.Fatalf("registered lines not ready: %v", ready)
	}
	for _, bad := range []string{"", "sip:99@127.0.0.1", "99\r\nX-Bad: 1"} {
		if err := engine.PhoneCommand("200", "dial", bad); err == nil {
			t.Fatalf("invalid dial target %q accepted", bad)
		}
	}
	if err := engine.PhoneCommand("200", "answer", ""); err == nil {
		t.Fatal("idle line answered")
	}
	dial := func() cancelWireCall {
		t.Helper()
		check(engine.PhoneCommand("200", "dial", "600"))
		req, addr := readCorrelationWireRequest(t, pbx, sip.INVITE)
		if addr.Port != contacts["200"].Port || req.Recipient.User != "600" || req.From().Address.User != "200" {
			t.Fatalf("wrong outbound line or target: %v", req)
		}
		events.expect(t, ctx, "200", "dialing", "600", req.CallID().Value())
		return cancelWireCall{peer: pbx, addr: addr, invite: req}
	}
	invite := func(id string) *sip.Request {
		t.Helper()
		req := prackWireInvite(pbx, contacts["201"], id)
		req.Via().Params.Add("branch", "z9hG4bK-"+id)
		req.Recipient.User, req.To().Address.User = "201", "201"
		req.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		req.SetBody([]byte(sdp))
		writePRACKWire(t, pbx, contacts["201"], req)
		return req
	}
	command := func(id, action, value string) <-chan error {
		return async(func() error { return engine.PhoneCommand(id, action, value) })
	}

	first := dial()
	first.respond(t, first.invite, 180)
	rejected := invite("declined")
	readPRACKWireResponse(t, pbx, sip.INVITE, 180)
	events.expect(t, ctx, "201", "incoming", "100", "declined")
	reject := command("201", "reject", "")
	refusal := readPRACKWireResponse(t, pbx, sip.INVITE, 486)
	writePRACKWire(t, pbx, contacts["201"], prackWireRequest(rejected, refusal, sip.ACK, 0, "declined"))
	check(<-reject)
	events.expect(t, ctx, "201", "ended", "100", "declined")
	hang := command("200", "hangup", "")
	request := first.readMatched(t, sip.CANCEL)
	first.respond(t, request, 200)
	first.respond(t, first.invite, 487)
	first.readMatched(t, sip.ACK)
	check(<-hang)
	events.expect(t, ctx, "200", "ended", "600", first.invite.CallID().Value())

	inbound := invite("accepted")
	readPRACKWireResponse(t, pbx, sip.INVITE, 180)
	events.expect(t, ctx, "201", "incoming", "100", "accepted")
	answer := command("201", "answer", "")
	ok := readPRACKWireResponse(t, pbx, sip.INVITE, 200)
	writePRACKWire(t, pbx, contacts["201"], prackWireRequest(inbound, ok, sip.ACK, 0, "accepted-ack"))
	check(<-answer)
	events.expect(t, ctx, "201", "connected", "100", "accepted")
	unsolicited := prackWireRequest(inbound, ok, sip.REFER, 1, "remote-refer")
	unsolicited.AppendHeader(sip.HeaderClone(inbound.Contact()))
	unsolicited.AppendHeader(sip.NewHeader("Refer-To", "<sip:999@"+pbx.LocalAddr().String()+">"))
	writePRACKWire(t, pbx, contacts["201"], unsolicited)
	readPRACKWireResponse(t, pbx, sip.REFER, sip.StatusNotAcceptable)
	dtmf := async(func() error { return engine.SendLiveDTMF("201", "accepted", "5", "sip-info") })
	info, from := readCorrelationWireRequest(t, pbx, sip.INFO)
	if info.CallID().Value() != "accepted" || !strings.Contains(string(info.Body()), "Signal=5") || from.Port != contacts["201"].Port {
		t.Fatalf("wrong live DTMF: %v", info)
	}
	writePRACKWire(t, pbx, from, sip.NewResponseFromRequest(info, 200, "OK", nil))
	check(<-dtmf)
	if err := engine.PhoneCommand("201", "play", t.TempDir()+"/missing.wav"); err == nil {
		t.Fatal("missing file accepted")
	}
	check(engine.PhoneCommand("201", "play", "builtin:hello-ko"))
	buf := make([]byte, 1500)
	n, _, err := audio.ReadFromUDP(buf)
	check(err)
	var packet rtp.Packet
	check(packet.Unmarshal(buf[:n]))
	if packet.PayloadType != 0 || len(packet.Payload) != 160 {
		t.Fatalf("unexpected playback packet: %v", packet.Header)
	}
	check(engine.PhoneCommand("201", "stopAudio", ""))
	writePRACKWire(t, pbx, contacts["201"], prackWireRequest(inbound, ok, sip.BYE, 2, "peer-bye"))
	readPRACKWireResponse(t, pbx, sip.BYE, 200)
	events.expect(t, ctx, "201", "ended", "100", "accepted")
	if err := engine.SendLiveDTMF("201", "accepted", "6", "sip-info"); err == nil {
		t.Fatal("live DTMF still available on terminated call")
	}

	second := dial()
	callID := second.invite.CallID().Value()
	outboundAudio := prackWireSocket(t, ctx)
	outboundSDP := strings.Replace(wsAudioSDP, "30200", strconv.Itoa(outboundAudio.LocalAddr().(*net.UDPAddr).Port), 1)
	if callID == first.invite.CallID().Value() {
		t.Fatal("new dial reused the cancelled SIP dialog")
	}
	outgoingAnswer := func(req *sip.Request, direction string) {
		reply := sip.NewResponseFromRequest(req, 200, "OK", nil)
		reply.To().Params.Add("tag", "peer")
		reply.AppendHeader(&sip.ContactHeader{Address: req.Recipient})
		reply.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		reply.SetBody([]byte(strings.Replace(outboundSDP, "sendrecv", direction, 1)))
		writePRACKWire(t, pbx, contacts["200"], reply)
		ack, _ := readCorrelationWireRequest(t, pbx, sip.ACK)
		if ack.CallID().Value() != callID || ack.CSeq().SeqNo != req.CSeq().SeqNo {
			t.Fatalf("wrong ACK: %v", ack)
		}
	}
	outgoingAnswer(second.invite, "sendrecv")
	events.expect(t, ctx, "200", "connected", "600", callID)
	for _, action := range []struct{ command, offer, response, phase string }{
		{"hold", "sendonly", "recvonly", "held"},
		{"resume", "sendrecv", "sendrecv", "connected"},
	} {
		done := command("200", action.command, "")
		reinvite, _ := readCorrelationWireRequest(t, pbx, sip.INVITE)
		if reinvite.CallID().Value() != callID || !strings.Contains(string(reinvite.Body()), "a="+action.offer) {
			t.Fatalf("wrong %s offer: %v", action.command, reinvite)
		}
		outgoingAnswer(reinvite, action.response)
		check(<-done)
		events.expect(t, ctx, "200", action.phase, "600", callID)
	}
	deniedTransfer := command("200", "transfer", "701")
	denied, _ := readCorrelationWireRequest(t, pbx, sip.REFER)
	second.respond(t, denied, 403)
	if err := <-deniedTransfer; err == nil {
		t.Fatal("rejected REFER succeeded")
	}
	pcm := t.TempDir() + "/prompt.pcm"
	check(os.WriteFile(pcm, make([]byte, 320), 0600))
	check(engine.PhoneCommand("200", "play", pcm))
	n, _, err = outboundAudio.ReadFromUDP(buf)
	check(err)
	check(packet.Unmarshal(buf[:n]))
	if packet.PayloadType != 0 || len(packet.Payload) != 160 || packet.Payload[0] != 0xff {
		t.Fatalf("expected local PCM silence after rejected transfer: %v", packet.Header)
	}
	transfer := command("200", "transfer", "700")
	refer, _ := readCorrelationWireRequest(t, pbx, sip.REFER)
	target, err := diago.ReferToURI(refer)
	check(err)
	if target.User != "700" || refer.CallID().Value() != callID {
		t.Fatalf("wrong transfer target: %v", refer)
	}
	second.respond(t, refer, 202)
	bye, _ := readCorrelationWireRequest(t, pbx, sip.BYE)
	second.respond(t, bye, 200)
	check(<-transfer)
	events.expect(t, ctx, "200", "ended", "600", callID)

	third := dial()
	callID = third.invite.CallID().Value()
	outgoingAnswer(third.invite, "sendrecv")
	events.expect(t, ctx, "200", "connected", "600", callID)
	hang = command("200", "hangup", "")
	bye, _ = readCorrelationWireRequest(t, pbx, sip.BYE)
	third.respond(t, bye, 481)
	if err := <-hang; err == nil {
		t.Fatal("failed BYE reported as a successful release")
	}
	select {
	case s := <-events.states:
		if s["phase"] != "error" || s["sipCallId"] != callID || s["error"] == "" {
			t.Fatalf("expected failed hangup: %v", s)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	pending := map[string]bool{"accepted": true, second.invite.CallID().Value(): true, callID: true}
	for len(pending) > 0 {
		select {
		case id := <-events.finals:
			delete(pending, id)
		case <-time.After(time.Second):
			t.Fatalf("RTP monitor still running after release: %v", pending)
		}
	}

	stopped := async(engine.StopScenario)
	for range lines {
		req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		if headerValue(req.GetHeader("Expires")) != "0" || contacts[req.To().Address.User].Port != addr.Port {
			t.Fatalf("expected unregister: %v", req)
		}
		writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
	}
	check(<-stopped)
	if err := engine.PhoneCommand("201", "dial", "600"); err == nil || engine.IsRunning() || len(events.GetEventsByName(EventStopped)) != 1 {
		t.Fatal("phone commands remained active after shutdown")
	}
	var path string
	for _, event := range events.GetEventsByName(ports.EventRTPTraffic) {
		if event.Data["recording"] != nil && event.Data["instanceId"] != "201" {
			t.Fatal("recorded a line without consent")
		}
		if event.Data["sipCallId"] == "accepted" && event.Data["recording"] == "ready" {
			path = event.Data["recordingPath"].(string)
		}
	}
	if info, err := os.Stat(path); err != nil || info.Size() <= 44 {
		t.Fatalf("missing finalized call audio: %v", err)
	}
}

func TestPhoneStopDuringRegister(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	engine := NewEngine(nil)
	engine.im.nextPort = nextAvailableUDPPort(t)
	engine.SetContext(ports.WithPhoneLines(ctx, phoneTestLines(pbx, "201"), nil))
	started := make(chan error, 1)
	go func() { started <- engine.StartScenario("operator-phone") }()
	readCorrelationWireRequest(t, pbx, sip.REGISTER)
	if err := engine.StopScenario(); err != nil {
		t.Fatal(err)
	}
	if err := <-started; !errors.Is(err, context.Canceled) || engine.IsRunning() {
		t.Fatalf("expected stopped pending registration, got %v", err)
	}
}

func TestPhoneRefreshFailureStopsRingingBeforeTerminalEvent(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 4*time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	engine := NewEngine(nil)
	engine.im.nextPort = nextAvailableUDPPort(t)
	lines := phoneTestLines(pbx, "200")
	config := lines["200"]
	config.RegisterIntervalSeconds = 1
	lines["200"] = config
	engine.SetContext(ports.WithPhoneLines(ctx, lines, nil))
	events := &TestEventEmitter{}
	engine.SetEventEmitter(events)
	started := make(chan error, 1)
	go func() { started <- engine.StartScenario("operator-phone") }()
	register, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(register, 200, "OK", nil))
	if err := <-started; err != nil {
		t.Fatal(err)
	}
	invite := prackWireInvite(pbx, addr, "ringing")
	writePRACKWire(t, pbx, addr, invite)
	readPRACKWireResponse(t, pbx, sip.INVITE, 180)
	refresh, _ := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	if refresh.CallID().Value() != register.CallID().Value() || refresh.CSeq().SeqNo <= register.CSeq().SeqNo || headerValue(refresh.GetHeader("Expires")) == "0" {
		t.Fatalf("expected REGISTER refresh: %v", refresh)
	}
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(refresh, 403, "Forbidden", nil))
	busy := readPRACKWireResponse(t, pbx, sip.INVITE, 486)
	writePRACKWire(t, pbx, addr, prackWireRequest(invite, busy, sip.ACK, 0, "invite-prack-test"))
	unregister, _ := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	if headerValue(unregister.GetHeader("Expires")) != "0" || unregister.CallID().Value() != register.CallID().Value() {
		t.Fatalf("expected unregister: %v", unregister)
	}
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(unregister, 200, "OK", nil))
	if !waitForEvent(t, events, EventFailed, time.Second) || engine.IsRunning() {
		t.Fatal("refresh denial did not fail the phone")
	}
	states := events.GetEventsByName("scenario:phone-state")
	if len(states) < 2 || states[len(states)-2].Data["phase"] != "ended" {
		t.Fatalf("ringing call not closed before registration failure: %v", states)
	}
	last := states[len(states)-1].Data
	if last["phase"] != "error" || last["instanceId"] != "200" || !strings.Contains(last["error"].(string), "403") {
		t.Fatalf("lost registration failure during call cleanup: %v", states)
	}
}

func TestPhoneStopWhileAnswerWaitsForACK(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	pbx := prackWireSocket(t, ctx)
	engine := NewEngine(nil)
	engine.im.nextPort = nextAvailableUDPPort(t)
	engine.SetContext(ports.WithPhoneLines(ctx, phoneTestLines(pbx, "200"), nil))
	events := &phoneWireEvents{states: make(chan map[string]any, 8)}
	engine.SetEventEmitter(events)
	start := make(chan error, 1)
	go func() { start <- engine.StartScenario("operator-phone") }()
	req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
	if err := <-start; err != nil {
		t.Fatal(err)
	}
	events.expect(t, ctx, "200", "ready", "", "")
	invite := prackWireInvite(pbx, addr, "no-ack")
	invite.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	invite.SetBody([]byte(wsAudioSDP))
	writePRACKWire(t, pbx, addr, invite)
	readPRACKWireResponse(t, pbx, sip.INVITE, 180)
	events.expect(t, ctx, "200", "incoming", "100", "no-ack")
	answer := make(chan error, 1)
	go func() { answer <- engine.PhoneCommand("200", "answer", "") }()
	readPRACKWireResponse(t, pbx, sip.INVITE, 200)
	stopped := make(chan error, 1)
	go func() { stopped <- engine.StopScenario() }()
	unregister, _ := readCorrelationWireRequest(t, pbx, sip.REGISTER)
	if headerValue(unregister.GetHeader("Expires")) != "0" {
		t.Fatal("phone did not unregister on stop")
	}
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(unregister, 200, "OK", nil))
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
	if err := <-answer; !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled answer, got %v", err)
	}
	for _, event := range events.GetEventsByName("scenario:phone-state") {
		if event.Data["phase"] == "connected" {
			t.Fatal("unacknowledged call was connected")
		}
	}
	if len(events.GetEventsByName(EventStopped)) != 1 || engine.IsRunning() {
		t.Fatal("stop did not interrupt ACK wait")
	}
}
