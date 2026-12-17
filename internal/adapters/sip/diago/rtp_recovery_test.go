package diago

import (
	"testing"
	"time"
)

func TestRTPPlaybackGap(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name       string
		priorAudio bool
		oldAudio   bool
		receives   func(int) bool
		transmits  func(int) bool
		wantTick   int
	}{
		{name: "stalled during active playback", priorAudio: true, wantTick: 9},
		{name: "never received audio"},
		{name: "audio was from an earlier window", priorAudio: true, oldAudio: true},
		{name: "continuous receive", receives: func(int) bool { return true }},
		{name: "brief gap", priorAudio: true, receives: func(tick int) bool { return tick >= 7 }},
		{name: "playback stopped", priorAudio: true, transmits: func(tick int) bool { return tick < 5 }},
		{name: "playback paused and resumed", priorAudio: true, transmits: func(tick int) bool { return tick < 5 || tick > 6 }, wantTick: 15},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			started := time.Unix(1, 0)
			lastAudio := time.Time{}
			if tt.priorAudio {
				lastAudio = started
				if tt.oldAudio {
					lastAudio = started.Add(-rtpRecoveryRecentRTP)
				}
			}
			gap := rtpPlaybackGap{txPackets: 200}
			txPackets := gap.txPackets
			var detectedAt int
			for tick := 1; tick <= 20; tick++ {
				now := started.Add(time.Duration(tick) * rtpRecoveryPoll)
				if tt.receives != nil && tt.receives(tick) {
					lastAudio = now
				}
				if tt.transmits == nil || tt.transmits(tick) {
					txPackets += 5
				}
				if gap.stalled(now, lastAudio, txPackets) {
					detectedAt = tick
					break
				}
			}
			if detectedAt != tt.wantTick {
				t.Fatalf("gap first detected at tick %d, want %d (0 means no recovery)", detectedAt, tt.wantTick)
			}
		})
	}
}
