package diago

import (
	"strings"
	"testing"

	"github.com/emiago/sipgo/sip"
)

func TestSessionTimerWireFields(t *testing.T) {
	const envelope = " sip:peer@127.0.0.1 SIP/2.0\r\nVia: SIP/2.0/UDP 127.0.0.1;branch=z9hG4bK-timer\r\nCall-ID: session-trace\r\nFrom: <sip:caller@host>;tag=caller\r\nTo: <sip:peer@127.0.0.1>;tag=receiver\r\nContent-Length: 0\r\n"
	for _, tc := range []struct {
		name, method, headers   string
		expires, minSE          any
		refresher               string
		se, min, supported, req bool
		expired                 bool
	}{
		{name: "compact header and small interval", method: "UPDATE", headers: "x: 89;extension=\"x;y\";REFRESHER=UAS\r\nk: 100rel, TiMeR\r\nRequired: timer\r\nMin-SE: 90\r\n", expires: uint32(89), minSE: uint32(90), refresher: "uas", se: true, min: true, supported: true},
		{name: "ambiguous aliases", method: "INVITE", headers: "x: 90;refresher=uac\r\nSession-Expires: 100;refresher=uas\r\nMin-SE: +90\r\nRequire: timer\r\n", se: true, min: true, req: true},
		{name: "invalid refresher", method: "INVITE", headers: "Session-Expires: 90;refresher=uac;refresher=uas\r\nSupported: notimer\r\n", se: true, expires: uint32(90)},
		{name: "overflow and oversized parameters", method: "INVITE", headers: "Session-Expires: 90;unused=" + strings.Repeat("x", 1024) + "\r\nMin-SE: 4294967296\r\n", se: true, min: true},
		{name: "timer BYE alongside another reason", method: "BYE", headers: "Reason: Q.850;cause=16;text=\"normal, clearing\", SIP; cause=408; text=\"Session Timer Expired\"\r\n", expired: true},
		{name: "invalid duplicate cause", method: "BYE", headers: "Reason: SIP;cause=;cause=408;text=\"Session Timer Expired\"\r\n"},
		{name: "ordinary timeout", method: "BYE", headers: "Reason: SIP;cause=408;text=\"Request Timeout\"\r\n"},
		{name: "not a BYE", method: "INVITE", headers: "Reason: SIP;cause=408;text=\"Session Timer Expired\"\r\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			packet := tc.method + envelope + "CSeq: 42 " + tc.method + "\r\n" + tc.headers + "\r\n"
			msg, err := sip.ParseMessage([]byte(packet))
			if err != nil {
				t.Fatal(err)
			}
			var event ActionLogEvent
			WithSIPTraceMessage("received", msg)(&event)
			detail := event.SIPMessage.Map()
			if detail["sessionExpires"] != tc.expires || detail["minSE"] != tc.minSE || detail["sessionExpiresPresent"] != tc.se || detail["minSEPresent"] != tc.min || detail["supportsTimer"] != tc.supported || detail["requiresTimer"] != tc.req {
				t.Fatalf("unexpected typed protocol metadata: %v", detail)
			}
			if actual, present := detail["sessionRefresher"]; tc.refresher == "" && present || tc.refresher != "" && actual != tc.refresher {
				t.Fatalf("sessionRefresher = %v (present: %t), want %q", actual, present, tc.refresher)
			}
			if (detail["sessionExpired"] == true) != tc.expired {
				t.Fatalf("sessionExpired = %v, want %t", detail["sessionExpired"], tc.expired)
			}
		})
	}
}
