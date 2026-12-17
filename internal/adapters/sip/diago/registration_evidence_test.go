package diago

import (
	"testing"
)

func TestRegistrationHeaderEvidence(t *testing.T) {
	for _, tc := range []struct {
		name, start, headers string
		wantExpires          any
		wantContacts         int
		wantFirstExpiry      any
		wantInvalid          bool
	}{
		{"negotiated contact expiry", "SIP/2.0 200 OK", "Contact: <sip:100:secret@phone.invalid:8080;transport=ws?Authorization=secret>;expires=60\r\nExpires: 3600\r\n", uint32(3600), 1, uint32(60), false},
		{"wildcard removal", "REGISTER sip:pbx.test SIP/2.0", "Contact: *\r\nExpires: 0\r\n", uint32(0), 1, nil, false},
		{"multiple observed bindings", "SIP/2.0 200 OK", "Contact: <sip:100@one.invalid>;expires=30\r\nContact: <sip:100@two.invalid>;expires=90\r\n", nil, 2, uint32(30), false},
		{"malformed contact expiry cannot fall back", "SIP/2.0 200 OK", "Contact: <sip:100@phone.invalid>;expires=bad\r\nExpires: 3600\r\n", uint32(3600), 1, nil, true},
		{"no invented expiry", "SIP/2.0 200 OK", "Contact: <sip:100@phone.invalid>\r\n", nil, 1, nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := tc.start + "\r\nCSeq: 7 REGISTER\r\nTo: <sip:100@pbx.test>\r\n" + tc.headers + "Content-Length: 0\r\n\r\n"
			msg, err := sipWireParser.ParseSIP([]byte(raw))
			if err != nil {
				t.Fatal(err)
			}
			var event ActionLogEvent
			WithSIPTraceMessage("received", msg)(&event)
			got := event.SIPMessage.Map()
			if got["registrationExpires"] != tc.wantExpires {
				t.Errorf("Expires = %v, want %v", got["registrationExpires"], tc.wantExpires)
			}
			contacts, _ := got["registrationContacts"].([]map[string]any)
			if len(contacts) != tc.wantContacts {
				t.Fatalf("contacts = %v, want %d", contacts, tc.wantContacts)
			}
			if contacts[0]["expires"] != tc.wantFirstExpiry || (contacts[0]["expiresInvalid"] == true) != tc.wantInvalid {
				t.Errorf("contact expiry evidence = %v", contacts[0])
			}
			if tc.name == "negotiated contact expiry" && contacts[0]["uri"] != "sip:100@phone.invalid:8080;transport=ws" {
				t.Errorf("contact leaked URI secrets: %v", contacts[0])
			}
			if event.SIPMessage.To != "100" {
				t.Errorf("registration AOR DN = %q", event.SIPMessage.To)
			}
		})
	}
}
