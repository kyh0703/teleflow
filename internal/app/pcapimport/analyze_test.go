package pcapimport

import (
	"encoding/json"
	"fmt"
	"net/netip"
	"slices"
	"strings"
	"testing"
)

var (
	first  = netip.MustParseAddrPort("192.0.2.1:5090")
	second = netip.MustParseAddrPort("192.0.2.2:5060")
	third  = netip.MustParseAddrPort("192.0.2.3:5063")
)

func addSignal(t *testing.T, a *Analyzer, src, dst netip.AddrPort, ms int64, method string, code, seq int, body string) {
	t.Helper()
	line := method + " sip:201@test.invalid SIP/2.0"
	if code != 0 {
		line = fmt.Sprintf("SIP/2.0 %d response", code)
	}
	from, to := "a", ";tag=b"
	if code == 0 && (method == "CANCEL" || method == "INVITE" && seq <= 2) {
		to = ""
	}
	if method == "BYE" && (src == second) == (code == 0) {
		from, to = "b", ";tag=a"
	}
	content := "application/sdp"
	if method == "INFO" {
		content = "application/dtmf-relay"
	}
	wire := fmt.Sprintf("%s\r\nv: SIP/2.0/UDP host;branch=z9hG4bK-%d\r\nf: <sip:alice@private.invalid>;tag=%s\r\nt: <sip:bob@test.invalid>%s\r\ni: dialog@example\r\nCSeq: %d %s\r\nAuthorization: Digest response=secret\r\nContent-Type: %s\r\nl: %d\r\n\r\n%s", line, seq, from, to, seq, method, content, len(body), body)
	if err := a.Observe(Packet{Source: src, Destination: dst, TimestampMS: 100000 + ms, Transport: "UDP", Payload: []byte(wire)}); err != nil {
		t.Fatal(err)
	}
}

func TestCallIsolationAndPrivacy(t *testing.T) {
	var a Analyzer
	addSignal(t, &a, first, second, 0, "INVITE", 0, 1, "")
	addSignal(t, &a, second, third, 5, "INVITE", 0, 1, "")
	addSignal(t, &a, second, first, 7, "INVITE", 407, 1, "")
	addSignal(t, &a, first, second, 9, "ACK", 0, 1, "")
	addSignal(t, &a, first, second, 10, "INVITE", 0, 2, "")
	addSignal(t, &a, third, second, 15, "INVITE", 486, 1, "")
	addSignal(t, &a, second, first, 22, "INVITE", 180, 2, "")
	addSignal(t, &a, second, first, 48, "INVITE", 180, 2, "")
	addSignal(t, &a, second, first, 380, "INVITE", 200, 2, "")
	addSignal(t, &a, first, second, 383, "ACK", 0, 2, "")
	addSignal(t, &a, first, second, 470, "INFO", 0, 3, "Signal=9\r\nDuration=160\r\n")
	addSignal(t, &a, second, first, 471, "INFO", 200, 3, "")
	addSignal(t, &a, second, first, 892, "BYE", 0, 5, "")
	addSignal(t, &a, first, second, 894, "BYE", 200, 5, "")
	p, err := a.Preview(Stats{Format: "PCAP", Packets: 14})
	if err != nil || len(p.Calls) != 2 {
		t.Fatalf("calls not split by network leg: %+v, %v", p, err)
	}
	call := p.Calls[0]
	want := []Step{{22, Ring, false, 180}, {380, Answer, false, 200}, {470, Info, true, 0}, {892, Release, false, 0}}
	if call.Blocked != "" || !slices.Equal(call.Steps, want) || call.Duplicates != 1 || !slices.Contains(call.Warnings, "auth") || !slices.Contains(call.Warnings, "dtmf") {
		t.Fatalf("wrong replay: %+v", call)
	}
	if other := p.Calls[1]; other.Blocked != "" || !slices.Equal(other.Steps, []Step{{10, Reject, false, 486}}) {
		t.Fatalf("lost rejected leg: %+v", other)
	}
	raw, _ := json.Marshal(p)
	for _, private := range []string{"Signal=9", "secret", "Authorization", "private.invalid", "alice", "bob"} {
		if strings.Contains(string(raw), private) {
			t.Errorf("leaked %s in preview", private)
		}
	}
}

func TestFinalChallengeWithoutRetryIsARejection(t *testing.T) {
	var a Analyzer
	addSignal(t, &a, first, second, 0, "INVITE", 0, 1, "")
	addSignal(t, &a, second, first, 50, "INVITE", 401, 1, "")
	addSignal(t, &a, first, second, 60, "ACK", 0, 1, "")
	p, err := a.Preview(Stats{})
	if err != nil || len(p.Calls) != 1 || p.Calls[0].Blocked != "" || p.Calls[0].FinalCode != 401 ||
		!slices.Equal(p.Calls[0].Steps, []Step{{50, Reject, false, 401}}) || slices.Contains(p.Calls[0].Warnings, "missing-ack") {
		t.Fatalf("lost terminal challenge: %+v %v", p, err)
	}
}

func TestUnreplayableCalls(t *testing.T) {
	for _, tc := range []struct {
		name, want string
		final      int
		method     string
	}{
		{"no final response", "incomplete", 180, ""},
		{"no hangup", "incomplete", 200, ""},
		{"wrong CANCEL sequence", "invalid", 180, "CANCEL"},
		{"unsupported redirect", "unsupported", 302, ""},
		{"transfer cannot become a plain call", "unsupported", 200, "REFER"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var a Analyzer
			addSignal(t, &a, first, second, 0, "INVITE", 0, 1, "")
			addSignal(t, &a, second, first, 10, "INVITE", tc.final, 1, "")
			if tc.method != "" {
				addSignal(t, &a, first, second, 20, tc.method, 0, 2, "")
			}
			p, err := a.Preview(Stats{})
			if err != nil || len(p.Calls) != 1 || p.Calls[0].Blocked != tc.want {
				t.Fatalf("got %+v, %v; want blocked %s", p, err, tc.want)
			}
		})
	}
}

func audio(host string, port int, direction string) string {
	return fmt.Sprintf("v=0\r\no=- 12 22 IN IP4 %s\r\ns=-\r\nc=IN IP4 %s\r\nt=0 0\r\nm=audio %d RTP/AVP 0 101\r\na=rtpmap:101 telephone-event/8000\r\na=%s\r\n", host, host, port, direction)
}

func TestNegotiatedMediaAndMidCallEvents(t *testing.T) {
	var a Analyzer
	offer := audio("192.0.2.1", 4000, "sendrecv")
	answer := audio("192.0.2.2", 6000, "sendrecv")
	addSignal(t, &a, first, second, 0, "INVITE", 0, 1, offer)
	addSignal(t, &a, second, first, 250, "INVITE", 200, 1, answer)
	addSignal(t, &a, first, second, 252, "ACK", 0, 1, "")
	for i, port := range []uint16{4000, 4000, 9999} {
		packet := Packet{Source: netip.AddrPortFrom(first.Addr(), port), Destination: netip.AddrPortFrom(second.Addr(), 6000), Transport: "UDP", TimestampMS: int64(100300 + i*20),
			Payload: []byte{128, 101, 0, byte(i), 0, 0, 0, 10, 1, 2, 3, 4, 9, 10, 0, 160}}
		if err := a.Observe(packet); err != nil {
			t.Fatal(err)
		}
	}
	addSignal(t, &a, first, second, 500, "INVITE", 0, 3, audio("192.0.2.1", 4000, "sendonly"))
	addSignal(t, &a, second, first, 510, "INVITE", 200, 3, answer)
	addSignal(t, &a, first, second, 511, "ACK", 0, 3, "")
	addSignal(t, &a, first, second, 900, "INVITE", 0, 4, offer)
	addSignal(t, &a, second, first, 910, "INVITE", 200, 4, answer)
	addSignal(t, &a, first, second, 912, "ACK", 0, 4, "")
	addSignal(t, &a, first, second, 50000, "BYE", 0, 5, "")
	p, err := a.Preview(Stats{})
	if err != nil || len(p.Calls) != 1 {
		t.Fatal(err, p)
	}
	call := p.Calls[0]
	want := []Step{{250, Answer, false, 200}, {300, RTPDigit, true, 0}, {500, Hold, true, 0}, {900, Retrieve, true, 0}, {50000, Release, true, 0}}
	if call.Blocked != "" || call.RTPPackets != 2 || !slices.Equal(call.Steps, want) || !slices.Contains(call.Warnings, "timing") || !slices.Contains(call.Warnings, "missing-bye-ok") {
		t.Fatalf("wrong media or steps: %+v", call)
	}
}
