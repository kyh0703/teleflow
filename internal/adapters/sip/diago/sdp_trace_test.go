package diago

import (
	"fmt"
	"testing"

	"github.com/emiago/sipgo/sip"
)

func TestWithSIPTraceMessage_AudioCodecs(t *testing.T) {
	const session = "v=0\r\no=- 1 1 IN IP4 192.0.2.1\r\ns=-\r\nc=IN IP4 192.0.2.1\r\nt=0 0\r\n"
	const active = session + "m=audio 4000 RTP/AVP 0 8 97 13 101 116\r\n" +
		"a=rtpmap:97 pcma/8000\r\na=rtpmap:101 telephone-event/8000\r\na=rtpmap:116 red/8000\r\n"
	const response = "SIP/2.0 183 Session Progress\r\n"
	const invite = "INVITE sip:callee@example.test SIP/2.0\r\n"
	const headers = "Via: SIP/2.0/UDP 192.0.2.1;branch=z9hG4bK-test\r\n" +
		"From: <sip:caller@example.test>;tag=caller\r\nTo: <sip:callee@example.test>\r\n" +
		"Call-ID: sdp-trace@example.test\r\nCSeq: 1 INVITE\r\n"
	wire := func(start, contentType, body string) string {
		if contentType != "" {
			contentType = "cOnTeNt-TyPe: " + contentType + "\r\n"
		}
		return fmt.Sprintf("%s%s%sContent-Length: %d\r\n\r\n%s", start, headers, contentType, len(body), body)
	}

	for _, tt := range []struct {
		name, contentType, body, want string
		request                       bool
	}{
		{
			name:        "request with active static codecs and auxiliary formats",
			contentType: `Application/SDP; charset="UTF-8"`,
			body:        active,
			want:        "PCMU,PCMA",
			request:     true,
		},
		{
			name:        "response resolves payloads only within their active audio section",
			contentType: "application/sdp",
			body: session +
				"m=video 4002 RTP/AVP 105\r\na=rtpmap:105 VP8/90000\r\n" +
				"m=audio 0 RTP/AVP 106\r\na=rtpmap:106 PCMU/8000\r\n" +
				"m=audio 4004 RTP/AVP 107\r\na=rtpmap:107 G722/8000\r\na=inactive\r\n" +
				"m=audio 4006 RTP/AVP 105 106 107 110\r\na=rtpmap:110 pCmA/8000\r\n",
			want: "PCMA",
		},
		{
			name:        "media direction overrides an inactive session",
			contentType: "application/sdp",
			body:        session + "a=inactive\r\nm=audio 4000 RTP/AVP 0\r\na=sendonly\r\n",
			want:        "PCMU",
		},
		{
			name:        "inherits inactive session direction",
			contentType: "application/sdp",
			body:        session + "a=inactive\r\nm=audio 4000 RTP/AVP 0\r\n",
		},
		{
			name:        "rejected audio",
			contentType: "application/sdp",
			body:        session + "m=audio 0 RTP/AVP 0\r\n",
		},
		{
			name:        "video without audio",
			contentType: "application/sdp",
			body:        session + "m=video 4002 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\n",
		},
		{
			name:        "malformed SDP",
			contentType: "application/sdp",
			body:        "m=audio 4000 RTP/AVP 0\r\n",
		},
		{
			name:        "malformed RTP encoding name",
			contentType: "application/sdp",
			body:        session + "m=audio 4000 RTP/AVP 97\r\na=rtpmap:97 PCMU,PCMA/8000\r\n",
		},
		{
			name:        "SDP-shaped text body",
			contentType: "text/plain",
			body:        active,
		},
		{
			name: "SDP-shaped body without content type",
			body: active,
		},
		{
			name:        "SDP only in the raw trace",
			contentType: "application/sdp",
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			start, direction := response, "received"
			if tt.request {
				start, direction = invite, "sent"
			}
			raw := wire(start, tt.contentType, tt.body)
			msg, err := sip.ParseMessage([]byte(raw))
			if err != nil {
				t.Fatalf("parse SIP fixture: %v", err)
			}
			if tt.body == "" {
				raw = wire(start, "application/sdp", active)
			}

			payload := &ActionLogEvent{}
			WithSIPTraceMessage(direction, msg, raw)(payload)
			detail, ok := payload.Map()["sipMessage"].(map[string]interface{})
			if !ok {
				t.Fatal("missing SIP message in trace")
			}
			got, present := detail["audioCodecs"]
			if tt.want == "" {
				if present {
					t.Fatalf("unexpected sipMessage.audioCodecs = %v", got)
				}
			} else if got != tt.want {
				t.Fatalf("sipMessage.audioCodecs = %v; want %q", got, tt.want)
			}
		})
	}
}

func TestWithSIPTraceMessage_AudioDirection(t *testing.T) {
	const session = "v=0\r\no=- 1 1 IN IP4 192.0.2.1\r\ns=-\r\nc=IN IP4 192.0.2.1\r\nt=0 0\r\n"
	const audio = "m=audio 4000 RTP/AVP 0\r\n"
	const anotherAudio = "m=audio 4002 RTP/AVP 8\r\n"
	const request = "INVITE sip:callee@example.test SIP/2.0"
	const response = "SIP/2.0 200 OK"
	for _, tc := range []struct {
		name, start, method, description, want string
		synthetic                              bool
	}{
		{name: "default sendrecv", start: request, method: "INVITE", description: audio, want: "sendrecv"},
		{name: "inherited sendonly", start: request, method: "INVITE", description: "a=sendonly\r\n" + audio, want: "sendonly"},
		{name: "answer media overrides session", start: response, method: "INVITE", description: "a=inactive\r\n" + audio + "a=recvonly\r\n", want: "recvonly"},
		{name: "inactive answer", start: response, method: "INVITE", description: audio + "a=inactive\r\n", want: "inactive"},
		{name: "video cannot override audio", start: request, method: "INVITE", description: audio + "m=video 4002 RTP/AVP 96\r\na=sendonly\r\n", want: "sendrecv"},
		{name: "matching streams", start: request, method: "INVITE", description: audio + "a=sendonly\r\n" + anotherAudio + "a=sendonly\r\n", want: "sendonly"},
		{name: "rejected stream does not conflict", start: request, method: "INVITE", description: "m=audio 0 RTP/AVP 0\r\na=inactive\r\n" + anotherAudio, want: "sendrecv"},
		{name: "conflicting streams", start: request, method: "INVITE", description: audio + "a=recvonly\r\n" + anotherAudio},
		{name: "conflicting attributes", start: response, method: "INVITE", description: audio + "a=sendonly\r\na=recvonly\r\n"},
		{name: "malformed direction", start: request, method: "INVITE", description: audio + "a=sendonly:ignored\r\n"},
		{name: "rejected audio only", start: response, method: "INVITE", description: "m=audio 0 RTP/AVP 0\r\n"},
		{name: "non RTP audio", start: request, method: "INVITE", description: "m=audio 4000 UDP 0\r\n"},
		{name: "invalid RTP payload type", start: request, method: "INVITE", description: "m=audio 4000 RTP/AVP 128\r\n"},
		{name: "non INVITE", start: response, method: "UPDATE", description: audio},
		{name: "synthetic invite", start: request, method: "INVITE", description: audio, synthetic: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := session + tc.description
			raw := fmt.Sprintf("%s\r\nCSeq: 2 %s\r\nContent-Type: application/sdp\r\nContent-Length: %d\r\n\r\n%s",
				tc.start, tc.method, len(body), body)
			msg, err := sip.ParseMessage([]byte(raw))
			if err != nil {
				t.Fatalf("parse SIP fixture: %v", err)
			}
			var event ActionLogEvent
			if tc.synthetic {
				withSIPMessageDetail("received", msg, false)(&event)
			} else {
				WithSIPTraceMessage("received", msg, raw)(&event)
			}
			got, present := event.SIPMessage.Map()["audioDirection"]
			if tc.want == "" && present || tc.want != "" && got != tc.want {
				t.Errorf("audioDirection = %v, want %q (empty means absent)", got, tc.want)
			}
		})
	}
}
