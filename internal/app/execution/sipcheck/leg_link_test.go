package sipcheck

import (
	"strings"
	"testing"
)

func TestLegLinkCorrelatesDifferentCallIDsAndRejectsCrossedArrivals(t *testing.T) {
	a, err := Parse(`LINK "Caller A" -> "Desk A" BY TOKEN TO 4001 <= 500ms`)
	if err != nil {
		t.Fatal(err)
	}
	b, err := Parse(`LINK "Caller B" -> "Desk B" BY TOKEN TO 4002 <= 500ms`)
	if err != nil {
		t.Fatal(err)
	}
	for _, crossed := range []bool{false, true} {
		name := "matching"
		aDesk, aTarget, bDesk, bTarget := "Desk A", "4001", "Desk B", "4002"
		if crossed {
			name, aDesk, aTarget, bDesk, bTarget = "crossed", bDesk, bTarget, aDesk, aTarget
		}
		t.Run(name, func(t *testing.T) {
			tracker := NewTracker([]Expectation{a, b}, true)
			observeLinkInvite(tracker, "sent", "caller-a", "Caller A", "out-a", "token-a", "100", "ivr", 1000)
			observeLinkInvite(tracker, "sent", "caller-b", "Caller B", "out-b", "token-b", "101", "ivr", 1001)
			observeLinkInvite(tracker, "received", bDesk, bDesk, "in-b", "token-b", "201", bTarget, 1050)
			observeLinkInvite(tracker, "received", aDesk, aDesk, "in-a", "token-a", "200", aTarget, 1500)
			observeLinkInvite(tracker, "received", aDesk, aDesk, "in-a", "token-a", "200", aTarget, 1510)
			result := tracker.Finish("completed", "", nil)
			if result.Passed == crossed || len(result.CallChecks) != 2 {
				t.Fatalf("unexpected verdict: %+v", result.CallChecks)
			}
			for i, check := range result.CallChecks {
				if check.Passed == crossed || check.Calls != 1 || len(check.Links) != 1 || check.Links[0].Passed == crossed {
					t.Fatalf("unexpected link result: %+v", check)
				}
				link := check.Links[0]
				if i == 0 && (link.OutboundCallID != "out-a" || link.InboundCallID != "in-a" || link.ElapsedMS == nil || *link.ElapsedMS != 500) {
					t.Fatalf("unexpected pairing: %+v", link)
				}
				if crossed && !strings.Contains(check.Failures[0].Reason, "wrong destination") {
					t.Fatalf("unexpected failure: %+v", check.Failures)
				}
			}
		})
	}
}

func TestLegLinkFailsClosedWithoutUniqueEvidence(t *testing.T) {
	for _, tc := range []struct {
		name, mode, outboundID, inboundID, token, inboundToken, ani, reason string
		duplicateOutgoing, duplicateIncoming                                bool
	}{
		{"missing forwarded token", "TOKEN", "out", "in", "marker", "", "1501", "no matching inbound", false, false},
		{"missing source token", "TOKEN", "out", "in", "", "marker", "1501", "outbound correlation token", false, false},
		{"ambiguous ANI across callers", "ANI", "out", "in", "", "", "1501", "not unique across outbound calls", true, false},
		{"forking arrivals", "TOKEN", "out", "in", "marker", "marker", "1501", "multiple inbound", false, true},
		{"rewritten Call-ID", "CALL-ID", "out", "in", "", "", "1501", "no matching inbound", false, false},
		{"preserved Call-ID", "CALL-ID", "same", "same", "", "", "1501", "", false, false},
		{"unique ANI", "ANI", "out", "in", "", "", "+821012345678", "", false, false},
		{"wrong Request-URI user", "CALL-ID", "same", "same", "", "", "1501", "wrong destination", false, false},
		{"late arrival", "CALL-ID", "same", "same", "", "", "1501", "exceeded its limit", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			want, err := Parse(`LINK caller -> receiver BY ` + tc.mode + ` TO 4002 <= 500ms`)
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{want}, false)
			observeLinkInvite(tracker, "sent", "caller", "Caller", tc.outboundID, tc.token, tc.ani, "ivr", 1000)
			if tc.duplicateOutgoing {
				observeLinkInvite(tracker, "sent", "another-caller", "Other", "other", "", tc.ani, "ivr", 1001)
			}
			target, at := "4002", int64(1200)
			if tc.name == "wrong Request-URI user" {
				target = "4003"
			}
			if tc.name == "late arrival" {
				at = 1501
			}
			observeLinkInvite(tracker, "received", "receiver", "Receiver", tc.inboundID, tc.inboundToken, tc.ani, target, at)
			if tc.duplicateIncoming {
				observeLinkInvite(tracker, "received", "other-receiver", "Other", "other", tc.inboundToken, tc.ani, target, at)
			}
			result := tracker.Finish("completed", "", nil)
			if result.Passed != (tc.reason == "") || len(result.CallChecks) != 1 || result.CallChecks[0].Calls != 1 {
				t.Fatalf("unexpected verdict: %+v", result.CallChecks)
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

func observeLinkInvite(t *Tracker, direction, instance, label, id, token, ani, target string, at int64) {
	t.Observe(map[string]any{
		"source": "sip", "instanceId": instance, "instanceLabel": label, "timestamp": at,
		"sipMessage": map[string]any{
			"messageType": "request", "method": "INVITE", "direction": direction, "callId": id,
			"correlationToken": token, "from": ani, "to": target, "fromTag": "tag",
		},
	})
}
