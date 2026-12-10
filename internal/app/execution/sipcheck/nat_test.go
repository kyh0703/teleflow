package sipcheck

import (
	"encoding/json"
	"strings"
	"testing"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestNATLinkSeparatesRegistrationSignalingAndAudio(t *testing.T) {
	for _, tc := range []struct{ edge, status, detail string }{
		{"translated", "passed", ""},
		{"wildcard-with-port-translation", "passed", ""},
		{"known-ip-only-translation", "passed", ""},
		{"no-register", "not-registered", "REGISTER"},
		{"other-register-branch", "not-registered", "REGISTER"},
		{"registered-after-dial", "not-registered", "REGISTER"},
		{"unregistered", "not-registered", "REGISTER"},
		{"same-address", "translation-unproven", "translation"},
		{"wildcard-without-port-translation", "translation-unproven", "translation"},
		{"unknown-socket", "translation-unproven", "translation"},
		{"no-rport", "translation-unproven", "translation"},
		{"no-invite", "no-inbound-invite", "INVITE"},
		{"wrong-number", "wrong-inbound", "destination"},
		{"missing-ack", "unconfirmed", "ACK"},
		{"wrong-ack-dialog", "unconfirmed", "ACK"},
		{"retry-other-token", "unconfirmed", "ACK"},
		{"wrong-audio-dialog", "audio-failed", "not measured"},
		{"no-audio", "audio-failed", "no G.711 RTP"},
		{"unexpected-audio-source", "audio-failed", "unexpected source"},
		{"silent-audio", "audio-failed", "silent"},
	} {
		t.Run(tc.edge, func(t *testing.T) {
			rule, err := Parse(`LINK caller -> "NAT phone" BY TOKEN TO 4200 NAT`)
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{rule}, false)
			var order int64
			sip := func(instance, id, method, dir, branch, toTag string, cseq uint32, code int, extra map[string]any) {
				order++
				kind := "request"
				if code != 0 {
					kind = "response"
				}
				msg := map[string]any{"callId": id, "method": method, "direction": dir, "branch": branch,
					"fromTag": "initial-tag", "toTag": toTag, "cseq": cseq, "responseCode": code, "messageType": kind, "inDialog": kind == "request" && toTag != "",
					"correlationToken": "one-call", "to": "4200"}
				for key, value := range extra {
					msg[key] = value
				}
				label := instance
				if instance == "phone" {
					label = "NAT phone"
				}
				tracker.Observe(map[string]any{"source": "sip", "instanceId": instance, "instanceLabel": label, "sequence": order, "timestamp": order, "sipMessage": msg})
			}
			register := func() {
				req := ports.NATRegisterTrace{Contact: "sip:4200@192.0.2.10:5060", SentBy: "192.0.2.10:5060", LocalSocket: "192.0.2.10:5070"}
				res := ports.NATRegisterTrace{Mapped: "198.51.100.24:41000"}
				switch tc.edge {
				case "same-address":
					res.Mapped = req.LocalSocket
				case "no-rport":
					res.Mapped = ""
				case "wildcard-with-port-translation":
					req.LocalSocket = "0.0.0.0:5070"
				case "wildcard-without-port-translation":
					req.LocalSocket = "0.0.0.0:41000"
				case "known-ip-only-translation":
					req.LocalSocket = "192.0.2.10:41000"
				case "unknown-socket":
					req.LocalSocket = ""
				}
				sip("phone", "reg-call", "REGISTER", "sent", "reg-first", "", 1, 0, map[string]any{"natRegister": req})
				sip("phone", "reg-call", "REGISTER", "received", "reg-first", "", 1, 401, map[string]any{"natRegister": res})
				sip("phone", "reg-call", "REGISTER", "sent", "reg-retry", "", 2, 0, map[string]any{"natRegister": req})
				responseBranch := "reg-retry"
				if tc.edge == "other-register-branch" {
					responseBranch = "other"
				}
				sip("phone", "reg-call", "REGISTER", "received", responseBranch, "", 2, 200, map[string]any{"natRegister": res})
				if tc.edge == "unregistered" {
					req.Removing = true
					sip("phone", "reg-call", "REGISTER", "sent", "reg-remove", "", 3, 0, map[string]any{"natRegister": req})
					sip("phone", "reg-call", "REGISTER", "received", "reg-remove", "", 3, 200, map[string]any{"natRegister": res})
				}
			}
			if tc.edge != "no-register" && tc.edge != "registered-after-dial" {
				register()
			}
			for _, leg := range []struct{ instance, dir, reply, tag string }{
				{"caller", "sent", "received", "caller-tag"}, {"phone", "received", "sent", "phone-tag"},
			} {
				phone := leg.instance == "phone"
				if phone && tc.edge == "no-invite" {
					continue
				}
				id, branch, cseq := leg.instance+"-call", "invite", uint32(1)
				var extra map[string]any
				if phone && tc.edge == "wrong-number" {
					extra = map[string]any{"to": "4999"}
				}
				sip(leg.instance, id, "INVITE", leg.dir, branch, "", cseq, 0, extra)
				if !phone && tc.edge == "registered-after-dial" {
					register()
				}
				if !phone && tc.edge == "retry-other-token" {
					sip(leg.instance, id, "INVITE", leg.reply, branch, leg.tag, cseq, 401, nil)
					branch, cseq = "retry", 2
					sip(leg.instance, id, "INVITE", leg.dir, branch, "", cseq, 0, map[string]any{"correlationToken": "another-call"})
				}
				sip(leg.instance, id, "INVITE", leg.reply, branch, leg.tag, cseq, 200, nil)
				ackTag := leg.tag
				if phone && tc.edge == "wrong-ack-dialog" {
					ackTag = "wrong-dialog"
				}
				if !phone || tc.edge != "missing-ack" {
					sip(leg.instance, id, "ACK", leg.dir, "ack", ackTag, cseq, 0, nil)
				}
				media := ports.NATMediaTrace{ExpectedSource: "198.51.100.90:22000"}
				sample := ports.ConnectedAudioSample{G711: true, AudioPackets: 7, NonSilentPackets: 6}
				if phone {
					switch tc.edge {
					case "no-audio":
						sample.AudioPackets, sample.NonSilentPackets = 0, 0
					case "silent-audio":
						sample.NonSilentPackets = 0
					case "unexpected-audio-source":
						sample.AudioPackets, sample.NonSilentPackets = 0, 0
						media.UnexpectedSource, media.UnexpectedPackets = "198.51.100.90:22999", 7
					case "wrong-audio-dialog":
						leg.tag = "wrong-dialog"
					}
				}
				tracker.Observe(map[string]any{"instanceId": leg.instance, "rtpQuality": rtpquality.Sample{}, "connectedAudio": sample, "natMedia": media,
					"sipLegDirection": leg.dir, "sipCallId": id, "sipFromTag": "initial-tag", "sipToTag": leg.tag})
			}
			result := tracker.Finish("completed", "", nil)
			if result.Passed != (tc.status == "passed") || len(result.CallChecks) != 1 {
				t.Fatalf("unexpected verdict: %+v", result)
			}
			check := result.CallChecks[0]
			report, err := json.Marshal(check)
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(string(report), `"status":"`+tc.status+`"`) {
				t.Fatalf("the report should identify %s: %s", tc.status, report)
			}
			if tc.detail != "" && (len(check.Failures) != 1 || !strings.Contains(check.Failures[0].Reason, tc.detail)) {
				t.Fatalf("expected a diagnosis containing %q, got %+v", tc.detail, check.Failures)
			}
			if tc.status == "passed" && (!strings.Contains(string(report), "198.51.100.24:41000") || strings.Count(string(report), `"status":"audible"`) != 2) {
				t.Fatalf("pass needs mapped endpoint and both audio directions: %s", report)
			}
		})
	}
}
