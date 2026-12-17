package diago

import (
	"testing"
	"testing/synctest"
	"time"

	"github.com/emiago/sipgo/sip"
)

func assertTraceSockets(t *testing.T, msg map[string]any, transport, local, remote string) {
	t.Helper()
	var source, destination any = local, remote
	if local == "" {
		source = nil
	}
	if msg["direction"] == "received" {
		source, destination = destination, source
	}
	if msg["sourceAddr"] != source || msg["destinationAddr"] != destination || msg["transport"] != transport {
		t.Fatalf("%s %s %v: got %v %v -> %v, want %s %v -> %v", msg["direction"], msg["method"], msg["responseCode"], msg["transport"], msg["sourceAddr"], msg["destinationAddr"], transport, source, destination)
	}
}

func TestProtocolTraceUsesArrivalBeforeInviteBarrier(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		engine, events := NewEngine(nil), &TestEventEmitter{}
		engine.SetEventEmitter(events)
		im := engine.im
		im.instances["callee"] = &ManagedInstance{Port: 15060}
		activeSIPTraceManagers.Store(im, struct{}{})
		defer activeSIPTraceManagers.Delete(im)
		const invite = "INVITE sip:5000@127.0.0.1 SIP/2.0\r\nVia: SIP/2.0/UDP 127.0.0.1:5060;branch=z9hG4bK-test\r\nFrom: <sip:4000@localhost>;tag=caller\r\nTo: <sip:5000@localhost>\r\nCall-ID: delayed-trace\r\nCSeq: 1 INVITE\r\nContent-Length: 0\r\n\r\n"
		im.inviteWrites.Store("delayed-trace", make(chan struct{}))
		time.Sleep(123 * time.Microsecond)
		arrival := time.Now()
		go sipTraceRouter{}.SIPTraceRead("UDP", "[::1]:15060", "[2001:db8::1]:35060", []byte(invite))
		synctest.Wait()
		if len(events.GetEventsByName(EventActionLog)) != 0 {
			t.Fatal("INVITE did not wait for the outbound trace")
		}
		time.Sleep(37 * time.Millisecond)
		im.completeInviteTrace("delayed-trace")
		synctest.Wait()
		logs := events.GetEventsByName(EventActionLog)
		if len(logs) != 1 {
			t.Fatalf("got %d events after releasing the INVITE", len(logs))
		}
		data := logs[0].Data
		detail := data["sipMessage"].(map[string]any)
		assertTraceSockets(t, detail, "UDP", "[::1]:15060", "[2001:db8::1]:35060")
		if data["timestamp"] != arrival.UnixMilli() || detail["timestampMicros"] != arrival.UnixMicro() {
			t.Fatalf("INVITE time = %v ms / %v µs, want arrival %d µs", data["timestamp"], detail["timestampMicros"], arrival.UnixMicro())
		}
	})
}

func TestProtocolTracePreservesUnparsedDatagram(t *testing.T) {
	im := NewInstanceManager()
	im.instances["endpoint"] = &ManagedInstance{Port: 15060}
	var called bool
	var message sip.Message
	var raw string
	im.SetSIPTraceHandler(func(_ time.Time, instance, direction string, msg sip.Message, wire sipTraceWire) {
		called = true
		if instance != "endpoint" || direction != "received" {
			t.Fatalf("wrong trace target: %s %s", instance, direction)
		}
		message = msg
		raw = wire.raw
	})
	im.handleSIPTrace(time.Now(), "received", sip.SocketInfo{Transport: "UDP", LocalAddr: "127.0.0.1:15060"}, []byte("invalid SIP datagram"))
	if !called || message != nil || raw != "invalid SIP datagram" {
		t.Fatalf("malformed datagram discarded: called=%t message=%v raw=%q", called, message, raw)
	}
	var event ActionLogEvent
	WithSIPTraceMessage("received", message, raw)(&event)
	data := event.SIPMessage.Map()
	if data["unparsed"] != true || data["raw"] != raw {
		t.Fatalf("raw-only message lacks parse status: %+v", data)
	}
}

func TestProtocolTraceLabelsRewrittenCopies(t *testing.T) {
	msg := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sip", User: "200", Host: "127.0.0.1"})
	engine, events := NewEngine(nil), &TestEventEmitter{}
	engine.SetEventEmitter(events)
	engine.emitTracedSIPMessage(time.Now(), "receiver", "received", msg, sipTraceWire{raw: msg.String(), rewritten: true})
	engine.emitTracedSIPMessage(time.Now(), "receiver", "sent", msg, sipTraceWire{raw: msg.String()})
	traces := events.GetEventsByName(EventActionLog)
	if len(traces) != 2 {
		t.Fatalf("missing trace events: %+v", traces)
	}
	received := traces[0].Data["sipMessage"].(map[string]any)
	sent := traces[1].Data["sipMessage"].(map[string]any)
	if received["rewritten"] != true || received["method"] != "INVITE" || received["raw"] != msg.String() {
		t.Fatalf("received copy lacks fidelity marker or SIP details: %+v", received)
	}
	if sent["rewritten"] == true {
		t.Fatalf("wire bytes mislabeled as rewritten: %+v", sent)
	}
}
