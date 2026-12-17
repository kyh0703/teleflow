package sipcheck

import (
	"strings"
	"testing"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestCallAudioChecksTheSelectedConfirmedDialog(t *testing.T) {
	tone := ports.ConnectedAudioSample{G711: true, AudioPackets: 7, NonSilentPackets: 3}
	for _, tc := range []struct {
		name, status, reason string
		windows              []ports.ConnectedAudioSample
		other                string
		fork, ambiguous      bool
	}{
		{name: "audible", status: "audible", windows: []ports.ConnectedAudioSample{tone}},
		{name: "silence is not audio", status: "silent", reason: "only silent", windows: []ports.ConnectedAudioSample{{G711: true, AudioPackets: 7}}},
		{name: "no RTP", status: "no-rtp", reason: "no G.711 RTP", windows: []ports.ConnectedAudioSample{{G711: true}}},
		{name: "unsupported codec", status: "unsupported-codec", reason: "no negotiated G.711", windows: []ports.ConnectedAudioSample{{}}},
		{name: "windows are not combined", status: "insufficient-audio", reason: "fewer than 3", windows: []ports.ConnectedAudioSample{{G711: true, AudioPackets: 2, NonSilentPackets: 2}, {G711: true, AudioPackets: 2, NonSilentPackets: 2}}},
		{name: "not measured", status: "not-measured", reason: "not measured"},
		{name: "other instance cannot supply audio", status: "not-measured", reason: "not measured", other: "other"},
		{name: "losing fork cannot supply audio", status: "not-measured", reason: "not measured", fork: true},
		{name: "unselected forks cannot decide the verdict", reason: "selected", fork: true, ambiguous: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			want, err := Parse("CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO")
			if err != nil {
				t.Fatal(err)
			}
			check := NewRunChecker([]Expectation{want}, nil, true)
			x := check.tracker
			observeSequenceMessage(x, "caller", "shared", "sent", "INVITE", "i", "", 1, 0, 1000)
			if tc.fork {
				observeSequenceMessage(x, "caller", "shared", "received", "INVITE", "i", "loser", 1, 200, 1011)
				observeSequenceMessage(x, "caller", "shared", "sent", "ACK", "l", "loser", 1, 0, 1012)
				observeCallAudioWindow(x, "caller", "shared", "loser", "sent", 1, tone)
				if !tc.ambiguous {
					check.Observe(ports.EventDialogSelected, map[string]any{"dialogSelected": true, "instanceId": "caller", "sipCallId": "shared", "sipFromTag": "origin", "sipToTag": "winner", "sipInviteCSeq": uint32(1)})
				}
			}
			observeSequenceMessage(x, "caller", "shared", "received", "INVITE", "i", "winner", 1, 200, 1020)
			observeSequenceMessage(x, "caller", "shared", "sent", "ACK", "w", "winner", 1, 0, 1021)
			for _, sample := range tc.windows {
				observeCallAudioWindow(x, "caller", "shared", "winner", "sent", 1, sample)
			}
			if tc.other != "" {
				observeCallAudioWindow(x, tc.other, "shared", "winner", "sent", 1, tone)
			}
			r := check.Finish("completed", "", nil)
			if r.Passed != (tc.reason == "") || len(r.CallChecks) != 1 || r.CallChecks[0].Calls != 1 {
				t.Fatalf("unexpected verdict: %+v", r.CallChecks)
			}
			c := r.CallChecks[0]
			if tc.reason != "" && (len(c.Failures) != 1 || c.Failures[0].Step != "RX AUDIO" || !strings.Contains(c.Failures[0].Reason, tc.reason)) {
				t.Fatalf("unexpected failure: %+v", c.Failures)
			}
			if tc.status != "" && (len(c.Audio) != 1 || c.Audio[0].CallID != "shared" || c.Audio[0].Instance != "caller" || c.Audio[0].Audio.Status != tc.status) {
				t.Fatalf("expected %q for caller/shared, got %+v", tc.status, c.Audio)
			}
		})
	}
}

func TestCallAudioRequiresAnInitialAnswerAndMatchingACK(t *testing.T) {
	for _, rule := range []string{
		"CALL TX INVITE -> RX AUDIO",
		"CALL TX INVITE -> RX INVITE=200 -> RX AUDIO",
		"CALL TX INVITE -> RX INVITE=486 -> TX ACK -> RX AUDIO",
		"CALL TX INVITE -> RX INVITE=200 -> TX ACK -> TX AUDIO",
		"CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO <= 1s",
		"CALL TX INVITE -> RX INVITE=200 -> TX ACK -> RX AUDIO -> TX BYE",
	} {
		if _, err := Parse(rule); err == nil {
			t.Errorf("accepted invalid audio rule %q", rule)
		}
	}
	want, err := Parse("CALL RX INVITE -> TX INVITE=200 -> RX ACK -> RX AUDIO")
	if err != nil {
		t.Fatal(err)
	}
	x := NewTracker([]Expectation{want}, false)
	observeSequenceMessage(x, "callee", "inbound", "received", "INVITE", "i", "", 4, 0, 1000)
	observeSequenceMessage(x, "callee", "inbound", "sent", "INVITE", "i", "local", 4, 200, 1010)
	observeSequenceMessage(x, "callee", "inbound", "received", "ACK", "a", "local", 5, 0, 1011)
	observeCallAudioWindow(x, "callee", "inbound", "local", "received", 4, ports.ConnectedAudioSample{G711: true, AudioPackets: 8, NonSilentPackets: 7})
	if r := x.Finish("completed", "", nil); r.Passed || r.CallChecks[0].Failures[0].Step != "RX ACK" {
		t.Fatalf("audio masked a missing matching ACK: %+v", r.CallChecks)
	}
	observeSequenceMessage(x, "callee", "inbound", "received", "ACK", "a2", "local", 4, 0, 1012)
	if r := x.Finish("completed", "", nil); !r.Passed {
		t.Fatalf("inbound confirmed dialog did not pass: %+v", r.CallChecks)
	}
}

func observeCallAudioWindow(t *Tracker, instance, call, tag, direction string, seq uint32, sample ports.ConnectedAudioSample) {
	t.Observe(map[string]any{
		"instanceId": instance, "sipCallId": call, "sipFromTag": "origin", "sipToTag": tag, "sipLegDirection": direction,
		"sipInviteCSeq": seq,
		"rtpQuality":    rtpquality.Sample{}, "connectedAudio": sample,
	})
}
