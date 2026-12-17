package diago

import (
	"fmt"
	"testing"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

func TestNATRegisterTraceFromSIPMessages(t *testing.T) {
	const (
		request  = "REGISTER sip:pbx.test SIP/2.0"
		response = "SIP/2.0 200 OK"
		via      = "SIP/2.0/UDP 192.0.2.10:5070;branch=z9hG4bK-register"
		contact  = "Contact: <sip:4200@192.0.2.10:5070;transport=udp>"
	)
	for _, tc := range []struct {
		name, direction, start, via, extra string
		want                               *ports.NATRegisterTrace
	}{
		{
			name: "request contact strips credentials and headers", direction: "sent", start: request, via: via + ";rport",
			extra: "Contact: <sip:4200:secret@[2001:db8::5]:5070;transport=udp;x-secret=opaque?Authorization=secret>\r\nAuthorization: Digest username=hidden",
			want:  &ports.NATRegisterTrace{Contact: "sip:4200@[2001:db8::5]:5070;transport=udp", SentBy: "192.0.2.10:5070"},
		},
		{
			name: "contact expiry overrides global zero", direction: "sent", start: request, via: via,
			extra: contact + ";Expires=120\r\nExpires: 0",
			want:  &ports.NATRegisterTrace{Contact: "sip:4200@192.0.2.10:5070;transport=udp", SentBy: "192.0.2.10:5070"},
		},
		{
			name: "contact expiry removes despite positive global expiry", direction: "sent", start: request, via: via,
			extra: contact + ";expires=0\r\nExpires: 120",
			want:  &ports.NATRegisterTrace{Contact: "sip:4200@192.0.2.10:5070;transport=udp", SentBy: "192.0.2.10:5070", Removing: true},
		},
		{
			name: "global expiry removes", direction: "sent", start: request, via: via, extra: contact + "\r\nExpires: 0",
			want: &ports.NATRegisterTrace{Contact: "sip:4200@192.0.2.10:5070;transport=udp", SentBy: "192.0.2.10:5070", Removing: true},
		},
		{
			name: "wildcard removes", direction: "sent", start: request, via: via, extra: "Contact: *",
			want: &ports.NATRegisterTrace{Contact: "*", SentBy: "192.0.2.10:5070", Removing: true},
		},
		{
			name: "top Via carries mapped IPv6", direction: "received", start: response,
			via:  "SIP/2.0/UDP [2001:db8::2]:5060;branch=z9hG4bK-top;Received=2001:db8::a;RPort=42000\r\nVia: " + via + ";received=203.0.113.55;rport=60000",
			want: &ports.NATRegisterTrace{Mapped: "[2001:db8::a]:42000"},
		},
		{
			name: "missing received cannot borrow the advertised IP", direction: "received", start: response, via: via + ";rport=42000",
			want: &ports.NATRegisterTrace{},
		},
		{
			name: "malformed received does not fall back", direction: "received", start: response, via: via + ";received=bad.example;rport=42000",
			want: &ports.NATRegisterTrace{},
		},
		{
			name: "bare rport does not assert mapping", direction: "received", start: response, via: via + ";received=203.0.113.55;rport",
			want: &ports.NATRegisterTrace{},
		},
		{
			name: "zero rport does not assert mapping", direction: "received", start: response, via: via + ";received=203.0.113.55;rport=0",
			want: &ports.NATRegisterTrace{},
		},
		{
			name: "out-of-range rport does not assert mapping", direction: "received", start: response, via: via + ";received=203.0.113.55;rport=65536",
			want: &ports.NATRegisterTrace{},
		},
		{
			name: "hostname is not a numeric endpoint", direction: "received", start: response,
			via: "SIP/2.0/UDP ua.test:5070;rport=42000", want: &ports.NATRegisterTrace{},
		},
		{name: "received request is not local registration", direction: "received", start: request, via: via, extra: contact},
		{name: "sent response is not local registration", direction: "sent", start: response, via: via},
		{name: "TCP registration is excluded", direction: "sent", start: request, via: "SIP/2.0/TCP 192.0.2.10:5070", extra: contact},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := fmt.Sprintf("%s\r\nVia: %s\r\nCall-ID: registration\r\nCSeq: 2 REGISTER\r\n%sContent-Length: 0\r\n\r\n", tc.start, tc.via, headerLine(tc.extra))
			msg, err := sip.ParseMessage([]byte(raw))
			if err != nil {
				t.Fatal(err)
			}
			msg.SetSource("203.0.113.10:5060")
			engine, events := NewEngine(nil), &TestEventEmitter{}
			engine.SetEventEmitter(events)
			engine.SetContext(ports.WithNATChecks(t.Context()))
			engine.emitTracedSIPMessage(time.Now(), "receiver", tc.direction, msg, sipTraceWire{})
			engine.SetContext(t.Context())
			engine.emitTracedSIPMessage(time.Now(), "receiver", tc.direction, msg, sipTraceWire{})
			traces := events.GetEventsByName(EventActionLog)
			if len(traces) != 2 {
				t.Fatalf("expected both SIP trace events, got %#v", traces)
			}
			detail := traces[0].Data["sipMessage"].(map[string]any)
			if detail["sourceAddr"] != nil || detail["destinationAddr"] != nil || detail["transport"] != nil {
				t.Fatal("SIP headers or routing data used as observed socket metadata")
			}
			got, ok := detail["natRegister"].(ports.NATRegisterTrace)
			if tc.want != nil && (!ok || got != *tc.want) || tc.want == nil && detail["natRegister"] != nil {
				t.Fatalf("NAT evidence = %#v, want %+v", detail["natRegister"], tc.want)
			}
			if detail := traces[1].Data["sipMessage"].(map[string]any); detail["natRegister"] != nil {
				t.Fatalf("NAT trace leaked into an opt-out run: %#v", detail)
			}
		})
	}
}

func headerLine(value string) string {
	if value == "" {
		return ""
	}
	return value + "\r\n"
}
