package sipcheck

import (
	"fmt"
	"strings"
	"testing"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestLinkResumeAudioRequiresFreshBilateralRecovery(t *testing.T) {
	for _, tc := range []struct{ name, edge, status, reason string }{
		{name: "fresh audio in both directions", status: "recovered"},
		{name: "limit is inclusive", edge: "limit", status: "recovered"},
		{name: "later RTP exceeded recovery limit", edge: "late", status: "late", reason: "exceeded"},
		{name: "hold only resumes on other endpoint", edge: "sdp", status: "not-resumed", reason: "sendrecv"},
		{name: "hold was never accepted", edge: "hold", status: "not-held", reason: "hold"},
		{name: "resume ACK missing", edge: "ack", status: "not-resumed", reason: "ACK"},
		{name: "response belongs to a different re-INVITE", edge: "branch", status: "not-resumed", reason: "ACK"},
		{name: "resume proof unavailable after latest hold", edge: "again", status: "not-resumed", reason: "sendrecv"},
		{name: "window started before resume and finished after it", edge: "stale", status: "unmeasured", reason: "not measured after resume"},
		{name: "audio belongs to another dialog fork", edge: "fork-audio", status: "unmeasured", reason: "not measured after resume"},
		{name: "audio measurement but silence", edge: "silent", status: "audio-failed", reason: "silent"},
		{name: "audio exists but proof has no timestamp", edge: "timing", status: "unavailable-timing", reason: "timing"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			expect, err := Parse(`LINK caller -> receiver BY TOKEN TO 200 <= 1500ms RESUME-AUDIO <= 300ms`)
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{expect}, false)
			a := resumeFixture{tracker: tracker, instance: "caller", id: "a", side: "sent", reverse: "received"}
			b := resumeFixture{tracker: tracker, instance: "receiver", id: "b", side: "received", reverse: "sent", edge: tc.edge}
			a.exchange(1, 1, "sendrecv", "sendrecv", true, true)
			b.exchange(2, 1, "sendrecv", "sendrecv", true, true)
			a.exchange(11, 2, "sendonly", "recvonly", true, true)
			b.exchange(12, 2, "sendonly", "recvonly", tc.edge != "hold", true)
			a.exchange(21, 3, "sendrecv", "sendrecv", true, true)
			answer := "sendrecv"
			if tc.edge == "sdp" {
				answer = "recvonly"
			}
			b.exchange(22, 3, "sendrecv", answer, true, tc.edge != "ack")
			if tc.edge == "again" {
				b.exchange(29, 4, "inactive", "inactive", true, true)
			}
			tone := ports.ConnectedAudioSample{G711: true, AudioPackets: 9, NonSilentPackets: 5}
			a.window(40, 1275, "remote-tag", tone)
			start, ready, tag := int64(41), int64(1275), "remote-tag"
			switch tc.edge {
			case "late":
				ready = 1541
			case "limit":
				ready = 1540
			case "timing":
				ready = 0
			case "stale":
				start = 23
			case "fork-audio":
				tag = "unrelated-fork"
			case "silent":
				tone.NonSilentPackets, ready = 0, 0
			}
			b.window(start, ready, tag, tone)
			result := tracker.Finish("completed", "", nil)
			if len(result.CallChecks) != 1 || result.Passed != (tc.reason == "") {
				t.Fatalf("unexpected hold/resume verdict: %+v", result.CallChecks)
			}
			check := result.CallChecks[0]
			if len(check.Links) != 1 || check.Links[0].InboundResume == nil || check.Links[0].InboundResume.Status != tc.status || check.Links[0].Passed != result.Passed {
				t.Fatalf("wrong evidence for receiver: %+v", check)
			}
			if tc.reason != "" && (len(check.Failures) != 1 || !strings.Contains(check.Failures[0].Reason, tc.reason)) {
				t.Fatalf("want %q in failure, got %+v", tc.reason, check.Failures)
			}
		})
	}
}

func TestLinkResumeAudioDeadlineIsIndependentOfInitialINVITE(t *testing.T) {
	for _, raw := range []string{
		`LINK caller -> receiver BY TOKEN RESUME-AUDIO`,
		`LINK caller -> receiver BY TOKEN <= 80ms RESUME-AUDIO <= 1s`,
	} {
		expect, err := Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		if !RequiresResumeAudio([]Expectation{expect}) || !RequiresConnectedAudio([]Expectation{expect}) {
			t.Fatalf("no wire or media evidence requested for %q", raw)
		}
	}
	for _, raw := range []string{
		`LINK caller -> receiver BY TOKEN AUDIO <= 80ms`,
		`LINK caller -> receiver BY TOKEN AUDIO RESUME-AUDIO`,
		`LINK caller -> receiver BY TOKEN RESUME-AUDIO <= 0ms`,
		`LINK caller -> receiver BY TOKEN RESUME-AUDIO <= 400us`,
	} {
		if _, err := Parse(raw); err == nil {
			t.Fatalf("accepted an invalid audio rule: %q", raw)
		}
	}
}

type resumeFixture struct {
	tracker                           *Tracker
	instance, id, side, reverse, edge string
}

func (f resumeFixture) exchange(at int64, cseq uint32, offer, answer string, successful, ack bool) {
	branch := fmt.Sprintf("b%d", cseq)
	toTag, token := "remote-tag", ""
	if cseq == 1 {
		toTag, token = "", "link-token"
	}
	f.trace(at, cseq, branch, f.side, "INVITE", 0, toTag, offer, token)
	code := 200
	if !successful {
		code = 488
	}
	responseBranch := branch
	if cseq == 3 && f.edge == "branch" {
		responseBranch = "no-such-reinvite"
	}
	f.trace(at+1, cseq, responseBranch, f.reverse, "INVITE", code, "remote-tag", answer, "")
	if ack {
		f.trace(at+2, cseq, "ack-"+branch, f.side, "ACK", 0, "remote-tag", "", "")
	}
}

func (f resumeFixture) trace(order int64, cseq uint32, branch, direction, method string, response int, toTag, mode, token string) {
	kind := "request"
	if response != 0 {
		kind = "response"
	}
	f.tracker.Observe(map[string]any{
		"instanceId": f.instance, "source": "sip", "sequence": order, "timestamp": int64(1000) + 10*order,
		"sipMessage": map[string]any{
			"messageType": kind, "direction": direction, "method": method, "responseCode": response,
			"audioDirection": mode, "callId": f.id, "fromTag": "initial-tag", "toTag": toTag, "inDialog": toTag != "",
			"cseq": cseq, "branch": branch, "correlationToken": token, "from": "100", "to": "200",
		},
	})
}

func (f resumeFixture) window(start, ready int64, toTag string, sample ports.ConnectedAudioSample) {
	f.tracker.Observe(map[string]any{
		"instanceId": f.instance, "sipCallId": f.id, "sipFromTag": "initial-tag", "sipToTag": toTag, "sipLegDirection": f.side,
		"rtpQuality": rtpquality.Sample{}, "connectedAudio": sample, "audioStartedSequence": start, "audioReadyAt": ready,
	})
}
