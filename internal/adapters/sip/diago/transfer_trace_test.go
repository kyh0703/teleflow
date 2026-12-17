package diago

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestTransferTraceHeaderEvidence(t *testing.T) {
	const local = "aaaaaaaa111122223333444455556666"
	const peer = "bbbbbbbb111122223333444455556666"
	for _, tc := range []struct {
		name, method, headers string
		want                  map[string]any
	}{
		{
			name: "forwarded INVITE preserves address order but drops credentials, URI parameters and display names", method: "INVITE",
			headers: "Referred-By: \"Agent, A\" <sips:500:private@pbx.test>;cid=\"a@pbx.test\"\r\n" +
				"Diversion: <sip:501@pbx.test?Authorization=private>;reason=busy\r\nDiversion: <tel:+502>\r\n" +
				"History-Info: <sip:501@pbx.test?Reason=SIP%3Bcause%3D302>;index=1, <sip:600@pbx.test>;index=1.1\r\n" +
				"P-Asserted-Identity: <tel:+400>, <sip:caller@pbx.test;token=private>\r\n" +
				"Session-ID: " + strings.ToUpper(local) + ";remote=" + peer + ";secret=private\r\n",
			want: map[string]any{
				"referredBy": "500", "diversion": []string{"501", "+502"}, "historyInfo": []string{"501", "600"},
				"assertedIdentity": []string{"+400", "caller"}, "sessionId": local, "sessionRemoteId": peer,
			},
		},
		{
			name: "standalone Replaces and compact referrer", method: "REFER",
			headers: "r: <sip:600@pbx.test>\r\nb: <sip:500@pbx.test>\r\nReplaces: consult@pbx;from-tag=x;to-tag=y\r\n",
			want:    map[string]any{"referredBy": "500", "referTarget": "600", "replacesCallId": "consult@pbx", "replacesFromTag": "x", "replacesToTag": "y"},
		},
		{
			name: "conflicting URI and standalone Replaces are not a dialog", method: "REFER",
			headers: "Refer-To: <sip:600@pbx.test?Replaces=hidden%3Bfrom-tag%3Dx%3Bto-tag%3Dy>\r\nReplaces: other;from-tag=x;to-tag=y\r\n",
			want:    map[string]any{"referTarget": "600", "replacesInvalid": true},
		},
		{
			name: "missing dialog tags and ambiguous headers", method: "INVITE",
			headers: "Replaces: partial;from-tag=x\r\nReferred-By: <sip:500@pbx.test>\r\nb: <sip:599@pbx.test>\r\n" +
				"Session-ID: " + local + ";remote=" + peer + ";remote=" + peer + "\r\n" +
				"History-Info: <sip:501@pbx.test>;index=1, <sip:600@pbx.test>\r\n" +
				"Diversion: <sip:501@pbx.test>\r\nDiversion: <sip:600@>\r\n",
			want: map[string]any{"replacesInvalid": true},
		},
		{
			name: "null session UUID does not create a common peer", method: "INVITE",
			headers: "Session-ID: " + local + ";remote=00000000000000000000000000000000\r\n",
			want:    map[string]any{"sessionId": local},
		},
		{
			name: "duplicate session and parameter-shaped username", method: "INVITE",
			headers: "Session-ID: " + local + "\r\nSession-ID: " + peer + "\r\n" +
				"Referred-By: <sip:token=private@pbx.test>\r\n",
		},
		{
			name: "credential-shaped escaped dialog reference", method: "REFER",
			headers: "Refer-To: <sip:600@pbx.test?Replaces=sip%3A500%3Aprivate%40pbx%3Bfrom-tag%3Dx%3Bto-tag%3Dy>\r\n",
			want:    map[string]any{"referTarget": "600", "replacesInvalid": true},
		},
		{
			name: "an empty trailing Session-ID parameter cannot supply a link", method: "INVITE",
			headers: "Session-ID: " + local + ";remote=" + peer + ";\r\n",
		},
		{
			name: "telephone transfer to a PBX", method: "REFER",
			headers: "Refer-To: <tel:+600;ext=42>\r\n",
			want:    map[string]any{"referTarget": "+600"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := tc.method + " sip:600@pbx.test SIP/2.0\r\nCall-ID: source\r\nFrom: <sip:400@pbx.test>;tag=f\r\nTo: <sip:600@pbx.test>\r\nCSeq: 1 " + tc.method + "\r\n" + tc.headers + "Content-Length: 0\r\n\r\n"
			msg, err := sipWireParser.ParseSIP([]byte(raw))
			if err != nil {
				t.Fatal(err)
			}
			var event, synthetic ActionLogEvent
			WithSIPTraceMessage("received", msg, raw)(&event)
			withSIPMessageDetail("received", msg, false)(&synthetic)
			got, generated := event.SIPMessage.Map(), synthetic.SIPMessage.Map()
			if strings.Contains(fmt.Sprint(got), "private") {
				t.Error("credential exposed in wire evidence")
			}
			for _, key := range []string{"referredBy", "diversion", "historyInfo", "assertedIdentity", "sessionId", "sessionRemoteId", "replacesInvalid", "referTarget", "replacesCallId", "replacesFromTag", "replacesToTag"} {
				if !reflect.DeepEqual(got[key], tc.want[key]) || generated[key] != nil {
					t.Errorf("%s = %v, want %v only on wire (synthetic %v)", key, got[key], tc.want[key], generated[key])
				}
			}
		})
	}
}
