package diago

import (
	"errors"
	"net"
	"os"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
)

func TestIndependentRegistrarsOnWire(t *testing.T) {
	w := startPairWire(t, "independent", false)
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	if a.String() != b.String() || primary.CallID().Value() == secondary.CallID().Value() {
		t.Fatalf("expected separate registrations from one phone: %v %v", primary, secondary)
	}
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 200, "OK", nil))
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 200, "OK", nil))
	w.ready(t)
	for _, peer := range []*net.UDPConn{w.primary, w.secondary} {
		id := "incoming-" + peer.LocalAddr().String()
		req := prackWireInvite(peer, a, id)
		req.Via().Params.Add("branch", sip.GenerateBranch())
		req.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		req.SetBody([]byte(wsAudioSDP))
		writePRACKWire(t, peer, a, req)
		readPRACKWireResponse(t, peer, sip.INVITE, 180)
		w.expect(t, w.ctx, "200", "incoming", "100", id)
		answer := pairWireAsync(func() error { return w.PhoneCommand("200", "answer", "") })
		res := readPRACKWireResponse(t, peer, sip.INVITE, 200)
		writePRACKWire(t, peer, a, prackWireRequest(req, res, sip.ACK, 0, "answer"))
		if err := <-answer; err != nil {
			t.Fatal(err)
		}
		w.expect(t, w.ctx, "200", "connected", "100", id)
		writePRACKWire(t, peer, a, prackWireRequest(req, res, sip.BYE, 1, "release"))
		readPRACKWireResponse(t, peer, sip.BYE, 200)
		w.expect(t, w.ctx, "200", "ended", "100", id)
	}
	for range 2 {
		w.hangup(t, w.primary, w.dial(t, w.primary))
	}
	if err := w.SelectPhoneRegistrar("200", true); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		w.hangup(t, w.secondary, w.dial(t, w.secondary))
	}
	if err := w.SelectPhoneRegistrar("200", false); err != nil {
		t.Fatal(err)
	}
	w.hangup(t, w.primary, w.dial(t, w.primary))
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, primary)
	unregisterPairWire(t, w.secondary, secondary)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestIndependentRegistrarUnavailableOnWire(t *testing.T) {
	w := startPairWire(t, "independent", false)
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 403, "Forbidden", nil))
	ok := sip.NewResponseFromRequest(secondary, 200, "OK", nil)
	ok.AppendHeader(sip.NewHeader("Expires", "2"))
	writePRACKWire(t, w.secondary, b, ok)
	w.ready(t)
	w.waitRegistrar(t, "secondary", "registered", false)
	if target, err := w.im.ResolveOutboundNumber("200", "600"); err == nil || target != "" {
		t.Fatalf("unexpected fallback after primary refusal: %s %v", target, err)
	}
	if err := w.SelectPhoneRegistrar("200", true); err != nil {
		t.Fatal(err)
	}
	w.hangup(t, w.secondary, w.dial(t, w.secondary))
	retry, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(retry, 200, "OK", nil))
	w.waitRegistrar(t, "primary", "registered", false)
	renew, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(renew, 403, "Forbidden", nil))
	w.waitRegistrar(t, "secondary", "failed", false)
	if target, err := w.im.ResolveOutboundNumber("200", "600"); err == nil || target != "" {
		t.Fatalf("unexpected failback after secondary refusal: %s %v", target, err)
	}
	restored, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(restored, 200, "OK", nil))
	w.waitRegistrar(t, "secondary", "registered", true)
	w.hangup(t, w.secondary, w.dial(t, w.secondary))
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, retry)
	unregisterPairWire(t, w.secondary, restored)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestIndependentMonitoringDisabledOnWire(t *testing.T) {
	w := startPairWire(t, "independent", false)
	primary, a := readCorrelationWireRequest(t, w.primary, sip.REGISTER)
	secondary, b := readCorrelationWireRequest(t, w.secondary, sip.REGISTER)
	writePRACKWire(t, w.primary, a, sip.NewResponseFromRequest(primary, 200, "OK", nil))
	writePRACKWire(t, w.secondary, b, sip.NewResponseFromRequest(secondary, 200, "OK", nil))
	w.ready(t)
	options := prackWireInvite(w.secondary, b, "peer-options")
	options.Method, options.CSeq().MethodName = sip.OPTIONS, sip.OPTIONS
	writePRACKWire(t, w.secondary, b, options)
	readPRACKWireResponse(t, w.secondary, sip.OPTIONS, 200)
	if err := w.primary.SetReadDeadline(time.Now().Add(5500 * time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	var buf [2048]byte
	if n, _, err := w.primary.ReadFromUDP(buf[:]); !errors.Is(err, os.ErrDeadlineExceeded) {
		t.Fatalf("unexpected traffic with monitoring disabled: %s %v", buf[:n], err)
	}
	deadline, _ := w.ctx.Deadline()
	if err := w.primary.SetReadDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	done := pairWireAsync(w.StopScenario)
	unregisterPairWire(t, w.primary, primary)
	unregisterPairWire(t, w.secondary, secondary)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if events := w.GetEventsByName("scenario:pbx-monitor"); len(events) != 0 {
		t.Fatalf("disabled monitor produced events: %v", events)
	}
}
