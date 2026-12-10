package sipcheck

import (
	"strings"
	"testing"
)

func TestEarlyMediaRules(t *testing.T) {
	for _, tc := range []struct {
		name, sdp, kind, codec, reason string
		at                             int64
		payload                        int
	}{
		{"negotiated speech within limit", "PCMU", "audio", "PCMU", "", 1250, 0},
		{"active SDP missing", "", "", "", "active audio SDP", 0, 0},
		{"SDP codec differs", "PCMA", "", "", "SDP does not offer PCMU", 0, 0},
		{"SDP but no packets", "PCMU", "", "", "No early RTP", 0, 0},
		{"RTP but no non-silent samples", "PCMU", "rtp", "PCMU", "No non-silent G.711", 1100, 0},
		{"unknown payload", "PCMU", "mismatch", "", "not negotiated", 1100, 112},
		{"other negotiated codec", "PCMU,PCMA", "audio", "PCMA", "expected PCMU", 1100, 8},
		{"audio outside limit", "PCMU", "audio", "PCMU", "exceeded its limit", 1251, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			want, err := Parse("CALL TX INVITE -> RX INVITE=183 SDP=PCMU -> RX EARLY-AUDIO=PCMU <= 200ms")
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{want}, false)
			observeSequenceMessage(tracker, "trunk", "call", "sent", "INVITE", "via", "", 1, 0, 1000)
			observeSequenceMessage(tracker, "trunk", "call", "received", "INVITE", "via", "remote", 1, 183, 1020)
			if tc.kind != "" {
				tracker.Observe(map[string]any{"source": "early-media", "instanceId": "trunk", "callId": "call", "branch": "via", "cseq": uint32(1), "toTag": "remote", "signalAt": int64(1050), "timestamp": tc.at, "kind": tc.kind, "codec": tc.codec, "payloadType": tc.payload})
			}
			tracker.Observe(map[string]any{"source": "sip", "instanceId": "trunk", "timestamp": int64(1050), "sipMessage": map[string]any{
				"callId": "call", "branch": "via", "cseq": uint32(1), "toTag": "remote", "direction": "received", "method": "INVITE", "messageType": "response", "responseCode": 183, "audioCodecs": tc.sdp,
			}})
			result := tracker.Finish("completed", "", nil)
			if len(result.CallChecks) != 1 || result.Passed != (tc.reason == "") {
				t.Fatalf("unexpected early media result: %+v", result.CallChecks)
			}
			if tc.reason != "" {
				failures := result.CallChecks[0].Failures
				if len(failures) != 1 || !strings.Contains(failures[0].Reason, tc.reason) {
					t.Fatalf("expected failure containing %q, got %+v", tc.reason, failures)
				}
			}
		})
	}
}

func TestEarlyMediaRuleRejectsMissingSDPStage(t *testing.T) {
	for _, rule := range []string{
		"CALL TX INVITE -> RX EARLY-RTP",
		"CALL TX INVITE -> RX INVITE=183 -> RX EARLY-RTP",
		"CALL TX INVITE -> RX INVITE=183 SDP -> TX EARLY-RTP",
		"CALL TX INVITE -> RX INVITE=183 SDP -> RX EARLY-RTP -> RX INVITE=200",
		"CALL TX INVITE -> RX INVITE=183 SDP -> RX EARLY-AUDIO=OPUS",
	} {
		if _, err := Parse(rule); err == nil {
			t.Errorf("accepted invalid early media rule %q", rule)
		}
	}
}
