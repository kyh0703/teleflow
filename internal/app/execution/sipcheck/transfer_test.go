package sipcheck

import (
	"strings"
	"testing"

	"teleflow/internal/core/execution/ports"
)

func TestTransferChecksActualReferredDialog(t *testing.T) {
	for _, tc := range []struct {
		name, omit, reason string
		attended           bool
	}{
		{name: "blind transfer"},
		{name: "attended transfer", attended: true},
		{name: "accepted REFER alone", omit: "handoff", reason: "Final REFER NOTIFY"},
		{name: "final NOTIFY rejected", omit: "bad-notify", reason: "486"},
		{name: "wrong NOTIFY transaction ID", omit: "wrong-notify-id", reason: "Final REFER NOTIFY"},
		{name: "other outgoing REFER prevents attributing an id-less NOTIFY", omit: "ambiguous-notify", reason: "Final REFER NOTIFY"},
		{name: "unrelated subsequent call", omit: "other-token", reason: "matching new INVITE"},
		{name: "wrong target extension", omit: "wrong-number", reason: "wrong target"},
		{name: "unacknowledged success response", omit: "ack", reason: "200/ACK"},
		{name: "audio on an unrelated dialog", omit: "audio", reason: "not measured"},
		{name: "target receives silent audio", omit: "silent", reason: "only silent"},
		{name: "original leg left open", omit: "bye", reason: "original dialog"},
		{name: "auto cleanup cannot close the original leg for verification", omit: "cleanup", reason: "original dialog"},
		{name: "wrong attended replacement", omit: "replaces", attended: true, reason: "Replaces"},
		{name: "held consultation left open", omit: "consult-bye", attended: true, reason: "consultation dialog"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			expectation, err := Parse(`TRANSFER "Agent B" VIA "Caller A" TO "Agent C" NUMBER 300`)
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{expectation}, false)
			sip := transferFixture{tracker: tracker}
			refer := map[string]any{"transferToken": "handoff-token", "referTarget": "300"}
			if tc.attended {
				refer["replacesCallId"], refer["replacesFromTag"], refer["replacesToTag"] = "consult", "b-consult", "c-consult"
			}
			sip.observe("b", "Agent B", "original-b", "sent", "REFER", "r-b", 2, "b-original", "far-b", 0, refer)
			sip.observe("a", "Caller A", "original-a", "received", "REFER", "r-a", 20, "far-a", "a-original", 0, refer)
			sip.observe("b", "Agent B", "original-b", "received", "REFER", "r-b", 2, "b-original", "far-b", 202, nil)
			if tc.omit == "ambiguous-notify" {
				sip.observe("b", "Agent B", "original-b", "sent", "REFER", "r-2", 3, "b-original", "far-b", 0, nil)
			}
			if tc.omit != "handoff" {
				notify := map[string]any{"referStatus": 200}
				if tc.omit == "bad-notify" {
					notify["referStatus"] = 486
				}
				if tc.omit == "wrong-notify-id" {
					notify["referEventId"] = uint32(99)
				}
				sip.observe("b", "Agent B", "original-b", "received", "NOTIFY", "notify", 11, "far-b", "b-original", 0, notify)
				initial := map[string]any{"correlationToken": "handoff-token", "to": "300"}
				if tc.omit == "other-token" {
					initial["correlationToken"] = "different-token"
				}
				if tc.omit == "wrong-number" {
					initial["to"] = "301"
				}
				if tc.attended {
					initial["replacesCallId"], initial["replacesFromTag"], initial["replacesToTag"] = "consult", "b-consult", "c-consult"
				}
				if tc.omit == "replaces" {
					initial["replacesToTag"] = "unrelated-tag"
				}
				sip.observe("a", "Caller A", "new-a", "sent", "INVITE", "i-a", 1, "a-new", "", 0, initial)
				sip.observe("c", "Agent C", "new-c", "received", "INVITE", "i-c", 1, "far-c", "", 0, initial)
				sip.observe("c", "Agent C", "new-c", "sent", "INVITE", "i-c", 1, "far-c", "c-new", 200, nil)
				sip.observe("a", "Caller A", "new-a", "received", "INVITE", "i-a", 1, "a-new", "far-new", 200, nil)
				sip.observe("a", "Caller A", "new-a", "sent", "ACK", "a-a", 1, "a-new", "far-new", 0, nil)
				if tc.omit != "ack" {
					sip.observe("c", "Agent C", "new-c", "received", "ACK", "a-c", 1, "far-c", "c-new", 0, nil)
				}
				tone := ports.ConnectedAudioSample{G711: true, AudioPackets: 8, NonSilentPackets: 4}
				observeConnectedAudio(tracker, "a", "new-a", "a-new", "sent", tone)
				audioID := "new-c"
				if tc.omit == "audio" {
					audioID = "unrelated"
				}
				if tc.omit == "silent" {
					tone.NonSilentPackets = 0
				}
				observeConnectedAudio(tracker, "c", audioID, "far-c", "received", tone)
			}
			sip.close("a", "Caller A", "original-a", "a-original", "far-a")
			if tc.omit != "bye" {
				sip.cleanup = tc.omit == "cleanup"
				sip.close("b", "Agent B", "original-b", "b-original", "far-b")
			}
			if tc.attended && tc.omit != "consult-bye" {
				sip.close("b", "Agent B", "consult", "b-consult", "c-consult")
				sip.close("c", "Agent C", "consult", "c-consult", "b-consult")
			}
			result := tracker.Finish("completed", "", nil)
			if len(result.CallChecks) != 1 || result.Passed != (tc.reason == "") {
				t.Fatalf("unexpected transfer verdict: %+v", result.CallChecks)
			}
			check := result.CallChecks[0]
			if len(check.Transfers) != 1 || check.Transfers[0].Passed != result.Passed {
				t.Fatalf("missing transfer evidence: %+v", check)
			}
			if tc.reason != "" && (len(check.Failures) != 1 || !strings.Contains(check.Failures[0].Reason, tc.reason)) {
				t.Fatalf("want failure containing %q, got %+v", tc.reason, check.Failures)
			}
		})
	}
}

type transferFixture struct {
	tracker *Tracker
	cleanup bool
}

func (f transferFixture) observe(instance, label, callID, direction, method, branch string, seq uint32, from, to string, code int, data map[string]any) {
	kind := "request"
	if code != 0 {
		kind = "response"
	}
	msg := map[string]any{
		"messageType": kind, "method": method, "direction": direction, "branch": branch, "cseq": seq,
		"callId": callID, "fromTag": from, "toTag": to, "inDialog": to != "", "responseCode": code,
	}
	for k, v := range data {
		msg[k] = v
	}
	f.tracker.Observe(map[string]any{"source": "sip", "instanceId": instance, "instanceLabel": label, "sipMessage": msg, "scenarioCleanup": f.cleanup})
}

func (f transferFixture) close(instance, label, callID, from, to string) {
	f.observe(instance, label, callID, "sent", "BYE", "bye", 30, from, to, 0, nil)
	f.observe(instance, label, callID, "received", "BYE", "bye", 30, from, to, 200, nil)
}
