package diago

import (
	"fmt"
	"strings"
	"testing"
)

func TestSIPHeaderEvidence(t *testing.T) {
	const (
		register = "REGISTER sip:pbx.test SIP/2.0\r\nCSeq: 1 REGISTER\r\n"
		answer   = "SIP/2.0 200 OK\r\nCSeq: 2 INVITE\r\n"
		bye      = "BYE sip:pbx.test SIP/2.0\r\nCSeq: 3 BYE\r\n"
		update   = "UPDATE sip:pbx.test SIP/2.0\r\nCSeq: 4 UPDATE\r\n"
		info     = "INFO sip:pbx.test SIP/2.0\r\nCSeq: 5 INFO\r\n"
		session  = "v=0\r\no=- 1 1 IN IP4 192.0.2.1\r\ns=-\r\nc=IN IP4 192.0.2.2\r\nt=0 0\r\n"
	)
	for _, tc := range []struct {
		name, headers, body string
		want                map[string]any
	}{
		{
			name: "first advertised endpoints only, no fabricated port",
			headers: register + "v: SIP/2.0/WSS phone.invalid;branch=z9hG4bK-test;RPort\r\n" +
				"Via: SIP/2.0/TCP proxy.test:5060;received=192.0.2.3;rport=5060\r\n" +
				"m: <sips:alice:private@[2001:db8::1]:9070;transport=ws?Authorization=private>\r\n" +
				"Contact: <sip:bob@proxy.test:5060>\r\nFrom: <sip:alice@pbx.test>;Tag=caller\r\n",
			want: map[string]any{"contactAddr": "[2001:db8::1]:9070", "viaAddr": "phone.invalid", "viaRport": "requested", "fromTag": "caller"},
		},
		{
			name: "response top Via mapping independent of Contact and socket",
			headers: answer + "Via: SIP/2.0/UDP [2001:db8::2]:6080;Received=2001:db8::4;RPORT=45000\r\n" +
				"Via: SIP/2.0/UDP proxy.test:5060;rport=40000\r\nContact: <sip:alice@phone.test>\r\n",
			want: map[string]any{"contactAddr": "phone.test", "viaAddr": "[2001:db8::2]:6080", "viaReceived": "2001:db8::4", "viaRport": "45000"},
		},
		{
			name:    "invalid mapping and wildcard do not imply endpoints",
			headers: register + "Via: SIP/2.0/UDP ua.test:65536;received=invalid.test;rport=70000\r\nContact: *\r\n",
		},
		{
			name:    "invalid IPv4 is not a hostname and bare response rport is not a mapping",
			headers: answer + "Via: SIP/2.0/UDP [2001:db8::8];rport\r\nContact: <sip:alice@192.0.2.999:5070>\r\n",
			want:    map[string]any{"viaAddr": "[2001:db8::8]"},
		},
		{
			name:    "first valid reason keeps quoted delimiters and escaped quotes",
			headers: bye + `Reason: OTHER;cause=3, q.850;Text="정상, 종료; \"OK\"";Cause=16, SIP;cause=200` + "\r\n",
			want:    map[string]any{"reasonProtocol": "Q.850", "reasonCause": 16, "reasonText": `정상, 종료; "OK"`},
		},
		{
			name:    "response Reason is distinct from status phrase",
			headers: answer + "Reason: SIP;cause=200;cause=408\r\nReason: sip; cause = 486; text=\"Busy Here\"\r\n",
			want:    map[string]any{"reasonProtocol": "SIP", "reasonCause": 486, "reasonText": "Busy Here"},
		},
		{
			name:    "unsafe reason text cannot disclose credentials",
			headers: bye + "Reason: SIP;cause=403;text=\"Authorization: Bearer private\"\r\n",
			want:    map[string]any{"reasonProtocol": "SIP", "reasonCause": 403},
		},
		{
			name:    "no cause inferred from a malformed value or its text",
			headers: bye + "Reason: Q.850;cause=16x;text=\"cause=16\", SIP;cause=999\r\n",
		},
		{
			name:    "media connection overrides session across video and rejected audio",
			headers: answer + "Content-Type: application/sdp\r\n",
			body: session + "m=video 5000 RTP/AVP 99\r\nm=audio 0 RTP/AVP 8\r\n" +
				"m=audio 6000 RTP/SAVP 0\r\nc=IN IP6 2001:db8::6\r\na=ice-pwd:private\r\n",
			want: map[string]any{"sdpAudioAddr": "[2001:db8::6]:6000"},
		},
		{
			name:    "UPDATE inherits session connection not origin",
			headers: update + "Content-Type: application/sdp\r\n",
			body:    session + "m=audio 4000 RTP/AVP 8\r\n",
			want:    map[string]any{"sdpAudioAddr": "192.0.2.2:4000"},
		},
		{
			name:    "malformed media connection cannot fall back to session",
			headers: answer + "Content-Type: application/sdp\r\n",
			body:    session + "m=audio 4000 RTP/AVP 8\r\nc=IN IP4 alice@example.test\r\n",
		},
		{
			name:    "media IP family mismatch cannot invent a destination",
			headers: answer + "Content-Type: application/sdp\r\n",
			body:    session + "m=audio 4000 RTP/AVP 8\r\nc=IN IP6 192.0.2.5\r\n",
		},
		{
			name:    "inactive stream cannot obscure active audio",
			headers: answer + "Content-Type: application/sdp\r\n",
			body:    session + "m=audio 4000 RTP/AVP 8\r\na=inactive\r\nm=audio 4002 RTP/AVP 8\r\n",
			want:    map[string]any{"sdpAudioAddr": "192.0.2.2:4002"},
		},
		{
			name:    "relay INFO by MIME type only",
			headers: info + "Content-Type: Application/DTMF-Relay; charset=UTF-8\r\n",
			body:    "private",
			want:    map[string]any{"dtmfInfo": true},
		},
		{
			name:    "simple INFO without inspecting body",
			headers: info + "c: application/dtmf\r\n",
			want:    map[string]any{"dtmfInfo": true},
		},
		{name: "other INFO", headers: info + "Content-Type: application/dtmf-other\r\n", body: "private"},
		{name: "INFO response", headers: "SIP/2.0 200 OK\r\nCSeq: 5 INFO\r\nContent-Type: application/dtmf\r\n"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := fmt.Sprintf("%sContent-Length: %d\r\n\r\n%s", tc.headers, len(tc.body), tc.body)
			msg, err := sipWireParser.ParseSIP([]byte(raw))
			if err != nil {
				t.Fatal(err)
			}
			var wire, synthetic ActionLogEvent
			WithSIPTraceMessage("received", msg, raw)(&wire)
			withSIPMessageDetail("received", msg, false)(&synthetic)
			got, generated := wire.SIPMessage.Map(), synthetic.SIPMessage.Map()
			if strings.Contains(fmt.Sprint(got), "private") {
				t.Error("sensitive data escaped into SIP trace")
			}
			for _, key := range []string{"contactAddr", "viaAddr", "viaReceived", "viaRport", "reasonProtocol", "reasonCause", "reasonText", "sdpAudioAddr", "dtmfInfo", "sourceAddr", "destinationAddr", "fromTag"} {
				if got[key] != tc.want[key] {
					t.Errorf("%s = %v, want %v", key, got[key], tc.want[key])
				}
				if key != "fromTag" && generated[key] != nil {
					t.Errorf("synthetic event exposed %s", key)
				}
			}
		})
	}
}
