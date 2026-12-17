package diago

import (
	"encoding/base64"
	"fmt"
	"strings"
	"testing"

	"github.com/emiago/sipgo/sip"
)

func TestWebSocketTraceRedactsCredentials(t *testing.T) {
	const raw = "REGISTER sip:alice:private@localhost SIP/2.0\r\nProxy-Authorization: Digest username=\"private\",\r\n response=\"private\"\r\nWWW-Authenticate: Digest nonce=\"private\"\r\nContact: <sip:200@localhost?Authorization=private>\r\nCSeq: 2 REGISTER\r\n\r\na=ice-pwd:private\r\n"
	var event ActionLogEvent
	WithSIPTraceMessage("received", nil, raw)(&event)
	if got := event.SIPMessage.Raw; strings.Contains(got, "private") || !strings.Contains(got, "CSeq: 2 REGISTER") {
		t.Fatal("credentials exposed or transaction lost in SIP trace")
	}
}

func TestSecureSIPTraceDoesNotExposeSDESKeys(t *testing.T) {
	const key = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVoxMjM0"
	const payload = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\nm=audio 9000 RTP/SAVP 0\r\na=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:" + key + "\r\n"
	req := sip.NewRequest(sip.INVITE, sip.Uri{Scheme: "sips", Host: "127.0.0.1"})
	req.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
	req.SetBody([]byte(payload))
	var event ActionLogEvent
	WithSIPTraceMessage("sent", req, req.String())(&event)
	if raw := event.SIPMessage.Raw; strings.Contains(raw, key) || !strings.Contains(raw, "m=audio 9000 RTP/SAVP 0") {
		t.Fatal("SDES keys must be removed without hiding the negotiated RTP profile")
	}
}

func TestRequiredSRTPRejectsPlaintextAndUnusableKeys(t *testing.T) {
	crypto := "a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:" + base64.StdEncoding.EncodeToString(make([]byte, 30))
	for _, tc := range []struct {
		name, media, attribute string
		passes                 bool
	}{
		{"secure audio", "m=audio 9000 RTP/SAVP 0", crypto, true},
		{"plaintext downgrade", "m=audio 9000 RTP/AVP 0", "", false},
		{"crypto inside plaintext offer", "m=audio 9000 RTP/AVP 0", crypto, false},
		{"missing crypto", "m=audio 9000 RTP/SAVP 0", "", false},
		{"invalid key", "m=audio 9000 RTP/SAVP 0", "a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:bad-key", false},
		{"rejected stream", "m=audio 0 RTP/SAVP 0", crypto, false},
		{"wrong suite", "m=audio 9000 RTP/SAVP 0", strings.Replace(crypto, "SHA1_80", "SHA1_32", 1), false},
		{"session rather than audio crypto", crypto, "m=audio 9000 RTP/SAVP 0", false},
		{"session crypto with valid audio crypto", crypto + "\r\nm=audio 9000 RTP/SAVP 0", crypto, false},
		{"malformed session crypto with valid audio crypto", "a=crypto:invalid inline:synthetic-key\r\nm=audio 9000 RTP/SAVP 0", crypto, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			response := sip.NewResponse(sip.StatusOK, "OK")
			response.AppendHeader(sip.NewHeader("Content-Type", "application/sdp"))
			response.SetBody([]byte(fmt.Sprintf("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nc=IN IP4 127.0.0.1\r\nt=0 0\r\n%s\r\n%s\r\n", tc.media, tc.attribute)))
			err := requireSecureInviteAnswer(nil)(response)
			if (err == nil) != tc.passes {
				t.Fatalf("secure answer result: %v, expected pass %v", err, tc.passes)
			}
			if err != nil && strings.Contains(err.Error(), "inline:") {
				t.Fatal("SRTP validation disclosed key material")
			}
		})
	}
}
