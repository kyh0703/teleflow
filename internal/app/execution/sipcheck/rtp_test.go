package sipcheck

import (
	"testing"

	"teleflow/internal/core/execution/rtpquality"
)

func TestRTPGatesUseAggregateLossAndWorstStreamQuality(t *testing.T) {
	gates, err := ParseGates("loss<=5,jitter<=5,mos>=4")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker(nil, false)
	high, low := 12.5, 0.1
	good, poor := 4.4, 3.8
	tracker.Observe(map[string]any{"rtpQuality": rtpquality.Sample{Received: 10, Lost: 4, ExpectedForLoss: 14, JitterMS: &high, MOS: &poor}})
	tracker.Observe(map[string]any{"rtpQuality": rtpquality.Sample{Received: 86, ExpectedForLoss: 86, JitterMS: &low, MOS: &good}})
	result := tracker.Finish("completed", "", gates)
	if result.Passed || !result.Gates[0].Passed || result.Gates[1].Passed || result.Gates[2].Passed {
		t.Fatalf("unexpected aggregate verdict: %+v", result.Gates)
	}
	if got := result.Metrics.RTP; got.Windows != 2 || got.Received != 96 || got.Lost != 4 || *got.LossPercent != 4 {
		t.Fatalf("unexpected RTP summary: %+v", got)
	}
}

func TestSilentCaptureDoesNotPassRTPGates(t *testing.T) {
	gates, err := ParseGates("loss<=100,jitter<=1000,mos>=1")
	if err != nil {
		t.Fatal(err)
	}
	tracker := NewTracker(nil, false)
	tracker.Observe(map[string]any{"rtpQuality": rtpquality.Sample{}})
	result := tracker.Finish("completed", "", gates)
	if result.Passed || result.Metrics.RTP.Windows != 1 {
		t.Fatalf("unexpected silent capture: %+v", result)
	}
	for _, gate := range result.Gates {
		if gate.Passed || gate.Actual != nil {
			t.Fatalf("silent audio should be unmeasured: %+v", gate)
		}
	}
}

func TestMixedRTPWindowsDoNotPassUsingOnlyHealthyMedia(t *testing.T) {
	gates, err := ParseGates("loss<=5,jitter<=30,mos>=4")
	if err != nil {
		t.Fatal(err)
	}
	jitter, mos := 2.0, 4.4
	tracker := NewTracker(nil, false)
	tracker.Observe(map[string]any{"rtpQuality": rtpquality.Sample{Received: 40, ExpectedForLoss: 40, JitterMS: &jitter, MOS: &mos}})
	tracker.Observe(map[string]any{"rtpQuality": rtpquality.Sample{}})
	result := tracker.Finish("completed", "", gates)
	if quality := result.Metrics.RTP; quality.Windows != 2 || quality.LossWindows != 1 || quality.JitterWindows != 1 || quality.MOSWindows != 1 {
		t.Fatalf("unexpected coverage: %+v", quality)
	}
	for _, gate := range result.Gates {
		if gate.Passed || gate.Actual == nil || gate.Reason != "incomplete RTP coverage: 1/2 eligible windows" {
			t.Errorf("healthy data must be displayed without passing incomplete coverage: %+v", gate)
		}
	}
}

func TestShortRTPWindowCanMeasureJitterButNotMOS(t *testing.T) {
	gates, err := ParseGates("loss<=5,jitter<=30,mos>=4")
	if err != nil {
		t.Fatal(err)
	}
	jitter, mos := 2.0, 4.4
	tracker := NewTracker(nil, false)
	tracker.Observe(map[string]any{"rtpQuality": rtpquality.Sample{Received: 40, ExpectedForLoss: 40, JitterMS: &jitter, MOS: &mos}})
	tracker.Observe(map[string]any{"rtpQuality": rtpquality.Sample{Received: 2, ExpectedForLoss: 2, JitterMS: &jitter}})
	result := tracker.Finish("completed", "", gates)
	if result.Passed || !result.Gates[0].Passed || !result.Gates[1].Passed || result.Gates[2].Passed ||
		result.Metrics.RTP.LossWindows != 2 || result.Metrics.RTP.JitterWindows != 2 || result.Metrics.RTP.MOSWindows != 1 {
		t.Fatalf("incorrect metric-specific coverage: %+v", result)
	}
}
