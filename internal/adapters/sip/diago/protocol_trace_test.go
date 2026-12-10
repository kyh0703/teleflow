package diago

import (
	"testing"

	"github.com/emiago/sipgo/sip"
)

func TestProtocolTracePreservesUnparsedDatagram(t *testing.T) {
	im := NewInstanceManager()
	im.instances["endpoint"] = &ManagedInstance{Port: 15060}
	var called bool
	var message sip.Message
	var raw string
	im.SetSIPTraceHandler(func(instance, direction string, msg sip.Message, wire ...string) {
		called = true
		if instance != "endpoint" || direction != "received" {
			t.Fatalf("wrong trace target: %s %s", instance, direction)
		}
		message = msg
		if len(wire) > 0 {
			raw = wire[0]
		}
	})
	im.SIPTraceRead("UDP", "127.0.0.1:15060", "127.0.0.1:15061", []byte("invalid SIP datagram"))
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
	engine.emitTracedSIPMessage("receiver", "received", msg, msg.String(), rewrittenTraceCopy)
	engine.emitTracedSIPMessage("receiver", "sent", msg, msg.String())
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
