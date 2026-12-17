package diago

import (
	"context"
	"fmt"
	"net"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"
	"teleflow/internal/core/execution/ports"
)

func TestPoolDispatchPilotOnWire(t *testing.T) {
	requireUDPNetworking(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	pbx, media := prackWireSocket(t, ctx), prackWireSocket(t, ctx)
	port := strconv.Itoa(pbx.LocalAddr().(*net.UDPAddr).Port)
	sdp := []byte(strings.Replace(wsAudioSDP, "30200", strconv.Itoa(media.LocalAddr().(*net.UDPAddr).Port), 1))
	eng, repo, events := newTestEngine(t, nextAvailableUDPPort(t))
	eng.SetContext(ctx)
	pool := func(start, end string) map[string]any {
		return map[string]any{"startDn": start, "endDn": end, "register": true, "pbxHost": "127.0.0.1", "pbxPort": port, "codecs": []string{"PCMU"}, "maxCall": 1, "cps": 1, "concurrencyCall": 1}
	}
	caller, receiver := pool("100", "100"), pool("200", "201")
	caller["dispatch"] = map[string]any{"mode": "pilot", "target": "8000", "peerId": "receive", "cooldownMs": 0}
	receiver["managedReceiver"] = true
	flow := buildTestFlowData(t, []FlowNode{
		{ID: "send", Type: "phonePool", Data: caller},
		{ID: "dial", Type: "command", Data: map[string]any{"command": "MakeCall", "number": "200"}},
		{ID: "connected", Type: "event", Data: map[string]any{"event": "Connected"}},
		{ID: "hold", Type: "event", Data: map[string]any{"event": "Timeout", "timeout": 100}},
		{ID: "release", Type: "command", Data: map[string]any{"command": "Release"}},
		{ID: "receive", Type: "phonePool", Data: receiver},
		{ID: "incoming", Type: "event", Data: map[string]any{"event": "Incoming", "matchMode": "any_caller"}},
		{ID: "answer", Type: "command", Data: map[string]any{"command": "Answer", "answerTrigger": "immediate"}},
		{ID: "audio", Type: "command", Data: map[string]any{"command": "PlayAudio", "playbackMode": "until_bye", "builtinAudio": "count-ko", "measureRtp": false}},
	}, []FlowEdge{{Source: "send", Target: "dial"}, {Source: "dial", Target: "connected"}, {Source: "connected", Target: "hold"}, {Source: "hold", Target: "release"}, {Source: "receive", Target: "incoming"}, {Source: "incoming", Target: "answer"}, {Source: "answer", Target: "audio"}})
	scn, err := repo.CreateScenarioWithFlowData(ctx, "default", "ACD dispatch", flow)
	if err != nil {
		t.Fatal(err)
	}
	started := make(chan error, 1)
	go func() { started <- eng.StartScenario(scn.ID) }()
	defer func() {
		if eng.IsRunning() {
			_ = eng.StopScenario()
		}
	}()
	contacts := make(map[string]*net.UDPAddr)
	for range 3 {
		req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		contact := req.Contact()
		if contact == nil || contact.Address.User != req.To().Address.User || contact.Address.Port != addr.Port {
			t.Fatalf("missing per-DN REGISTER contact: %s", req)
		}
		if contact.Address.User == "100" && (contacts["200"] == nil || contacts["201"] == nil) {
			t.Fatal("caller registered before all agents received their REGISTER responses")
		}
		contacts[contact.Address.User] = &net.UDPAddr{IP: addr.IP, Port: contact.Address.Port}
		writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
	}
	if err := <-started; err != nil {
		t.Fatal(err)
	}
	eng.mu.Lock()
	done := eng.runDone
	eng.mu.Unlock()
	invite, sender := readCorrelationWireRequest(t, pbx, sip.INVITE)
	if contacts["100"] == nil || contacts["200"] == nil || contacts["201"] == nil || len(invite.GetHeaders("Contact")) != 1 || invite.Contact().Address.User != "100" || invite.From().Address.User != "100" || invite.Recipient.User != "8000" {
		t.Fatalf("unexpected contacts %v or dialed route %v", contacts, invite)
	}
	writePRACKWire(t, pbx, sender, sip.NewResponseFromRequest(invite, 180, "Ringing", nil))
	dest := contacts["201"]
	incoming := func(dn string) *sip.Request {
		req := prackWireInvite(pbx, dest, "acd-"+dn)
		req.Via().Params.Add("branch", "z9hG4bK-acd-"+dn)
		req.Recipient.User, req.To().Address.User = dn, "8000"
		req.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
		req.SetBody(sdp)
		writePRACKWire(t, pbx, dest, req)
		return req
	}
	wrong := incoming("999")
	busy := readPRACKWireResponse(t, pbx, sip.INVITE, 486)
	writePRACKWire(t, pbx, dest, prackWireRequest(wrong, busy, sip.ACK, 0, "acd-999"))
	inbound := incoming("201")
	ok := readPRACKWireResponse(t, pbx, sip.INVITE, 200)
	writePRACKWire(t, pbx, dest, prackWireRequest(inbound, ok, sip.ACK, 0, "acd-ack"))
	res := sip.NewResponseFromRequest(invite, 200, "OK", sdp)
	res.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	res.AppendHeader(sip.NewHeader("Contact", fmt.Sprintf("<sip:8000@%s>", pbx.LocalAddr())))
	writePRACKWire(t, pbx, sender, res)
	readCorrelationWireRequest(t, pbx, sip.ACK)
	var packet [1500]byte
	if n, _, err := media.ReadFromUDP(packet[:]); err != nil || n <= 12 {
		t.Fatalf("receiver RTP not observed: n=%d err=%v", n, err)
	}
	bye, addr := readCorrelationWireRequest(t, pbx, sip.BYE)
	writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(bye, 200, "OK", nil))
	writePRACKWire(t, pbx, dest, prackWireRequest(inbound, ok, sip.BYE, 1, "acd-bye"))
	readPRACKWireResponse(t, pbx, sip.BYE, 200)
	for range 3 {
		req, addr := readCorrelationWireRequest(t, pbx, sip.REGISTER)
		expires, _ := req.Contact().Params.Get("expires")
		if expires != "0" && headerValue(req.GetHeader("Expires")) != "0" {
			t.Fatalf("expected unregister for %s", req.To().Address.User)
		}
		delete(contacts, req.To().Address.User)
		writePRACKWire(t, pbx, addr, sip.NewResponseFromRequest(req, 200, "OK", nil))
	}
	select {
	case <-done:
	case <-ctx.Done():
		t.Fatal("receiver kept scenario alive after the sender finished")
	}
	if len(contacts) != 0 || len(events.GetEventsByName(EventCompleted)) != 1 {
		t.Fatalf("remaining contacts %v; failures %v", contacts, events.GetEventsByName(EventFailed))
	}
	var final ports.PoolLoadSample
	for _, event := range events.GetEventsByName(ports.EventPoolLoad) {
		sample := event.Data["sample"].(ports.PoolLoadSample)
		if sample.PoolID != "send" {
			t.Fatalf("receiver ran an independent scheduler: %+v", sample)
		}
		if sample.Final {
			final = sample
		}
	}
	if final.Started != 1 || final.Succeeded != 1 {
		t.Fatalf("expected one completed dispatch, got %+v", final)
	}
}
