package sipcheck

import (
	"strings"
	"testing"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestLegLinkConnectedAudioRequiresBothMatchedLegs(t *testing.T) {
	tone := ports.ConnectedAudioSample{G711: true, AudioPackets: 8, NonSilentPackets: 3}
	for _, tc := range []struct {
		name, sipID, tag, direction, reason string
		arrivals                            []ports.ConnectedAudioSample
	}{
		{name: "both directions audible", arrivals: []ports.ConnectedAudioSample{tone}},
		{name: "one way silent", arrivals: []ports.ConnectedAudioSample{{G711: true, AudioPackets: 8}}, reason: "silent G.711 RTP"},
		{name: "one way has no RTP", arrivals: []ports.ConnectedAudioSample{{G711: true}}, reason: "no G.711 RTP"},
		{name: "no measurement", reason: "not measured"},
		{name: "unsupported codec", arrivals: []ports.ConnectedAudioSample{{}}, reason: "no negotiated G.711"},
		{name: "measurements cannot be summed", arrivals: []ports.ConnectedAudioSample{{G711: true, AudioPackets: 2, NonSilentPackets: 2}, {G711: true, AudioPackets: 2, NonSilentPackets: 2}}, reason: "fewer than 3"},
		{name: "different SIP call", sipID: "another-call", arrivals: []ports.ConnectedAudioSample{tone}, reason: "not measured"},
		{name: "different dialog tag", tag: "other-tag", arrivals: []ports.ConnectedAudioSample{tone}, reason: "not measured"},
		{name: "opposite role", direction: "sent", arrivals: []ports.ConnectedAudioSample{tone}, reason: "not measured"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			want, err := Parse(`LINK caller -> receiver BY TOKEN TO 200 <= 500ms AUDIO`)
			if err != nil {
				t.Fatal(err)
			}
			tracker := NewTracker([]Expectation{want}, false)
			observeLinkInvite(tracker, "sent", "caller", "Caller", "outbound", "token", "100", "ivr", 1000)
			observeLinkInvite(tracker, "received", "receiver", "Receiver", "inbound", "token", "100", "200", 1200)
			observeConnectedAudio(tracker, "caller", "outbound", "tag", "sent", tone)
			id, tag, dir := tc.sipID, tc.tag, tc.direction
			if id == "" {
				id = "inbound"
			}
			if tag == "" {
				tag = "tag"
			}
			if dir == "" {
				dir = "received"
			}
			for _, sample := range tc.arrivals {
				observeConnectedAudio(tracker, "receiver", id, tag, dir, sample)
			}
			result := tracker.Finish("completed", "", nil)
			if len(result.CallChecks) != 1 || result.Passed != (tc.reason == "") {
				t.Fatalf("unexpected connected-audio verdict: %+v", result.CallChecks)
			}
			check := result.CallChecks[0]
			if check.Calls != 1 || len(check.Links) != 1 || check.Links[0].Passed != result.Passed {
				t.Fatalf("expected one measured SIP pair: %+v", check)
			}
			if tc.reason != "" && (len(check.Failures) != 1 || !strings.Contains(check.Failures[0].Reason, tc.reason)) {
				t.Fatalf("expected failure containing %q, got %+v", tc.reason, check.Failures)
			}
		})
	}
}

func observeConnectedAudio(t *Tracker, instance, id, tag, direction string, sample ports.ConnectedAudioSample) {
	t.Observe(map[string]any{
		"instanceId": instance, "sipCallId": id, "sipFromTag": tag, "sipLegDirection": direction,
		"rtpQuality": rtpquality.Sample{}, "connectedAudio": sample,
	})
}
