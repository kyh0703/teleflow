package rtpquality

import (
	"math"
	"testing"
	"time"
)

func TestWindowCountsLossWithoutDoubleCountingReorderedPackets(t *testing.T) {
	var w Window
	start := time.Unix(1, 0)
	for _, p := range []struct {
		seq   uint16
		ticks uint32
		ms    int
	}{
		{65534, 0xfffffee0, 0}, {0, 32, 40}, {65535, 0xffffff80, 48}, {0, 32, 49}, {2, 352, 83},
	} {
		w.Observe(7, p.seq, p.ticks, start.Add(time.Duration(p.ms)*time.Millisecond), true)
	}
	got := w.Snapshot()
	if got.Received != 4 || got.Lost != 1 || got.JitterMS == nil || math.Abs(*got.JitterMS-3.203125) > 0.001 {
		t.Fatalf("unexpected loss or jitter: %+v", got)
	}
	if got.MOS != nil {
		t.Fatal("reported MOS without enough audio packets")
	}
}

func TestWindowReportsLossBasedMOSOnlyWithEnoughAudio(t *testing.T) {
	var traffic, dtmf Window
	start := time.Unix(1, 0)
	for i := range 25 {
		if i != 8 {
			traffic.Observe(1, uint16(i), uint32(i*160), start.Add(time.Duration(i)*20*time.Millisecond), true)
		}
		dtmf.Observe(2, uint16(i), 0, start, false)
	}
	var aggregate Aggregate
	aggregate.Add(dtmf.Snapshot())
	empty := aggregate.Metrics()
	if empty.Received != 0 || empty.LossPercent != nil || empty.JitterMS != nil || empty.MOS != nil {
		t.Fatalf("DTMF-only flow reported audio quality: %+v", empty)
	}
	aggregate.Add(traffic.Snapshot())
	got := aggregate.Metrics()
	if got.Windows != 2 || got.LossPercent == nil || *got.LossPercent != 4 || got.MOS == nil || *got.MOS < 3.9 || *got.MOS > 4.2 || got.JitterMS == nil || *got.JitterMS != 0 {
		t.Fatalf("unexpected measurement: %+v", got)
	}
}

func TestWindowSustainsLongCallsWithoutPerPacketAllocations(t *testing.T) {
	var w Window
	var i int
	start := time.Unix(1, 0)
	allocs := testing.AllocsPerRun(3, func() {
		for range 1 << 16 {
			if uint16(i) != 17 {
				w.Observe(1, uint16(i), uint32(i*160), start.Add(time.Duration(i)*20*time.Millisecond), true)
			}
			i++
		}
	})
	got := w.Snapshot()
	if got.Received != 262140 || got.Lost != 4 || got.ExpectedForLoss != 262144 || got.JitterMS == nil || *got.JitterMS != 0 {
		t.Fatalf("quality over four sequence cycles = %+v", got)
	}
	if allocs != 0 {
		t.Fatalf("steady RTP allocated %g times per sequence cycle", allocs)
	}
}

func TestWindowRetainsQualityAcrossSourceChurn(t *testing.T) {
	var w Window
	now := time.Unix(1, 0)
	for id := range uint32(1024) {
		w.Observe(2000, uint16(id), id*160, now.Add(time.Duration(id)*20*time.Millisecond), true)
		w.Observe(id, 1, 0, now, true)
		w.Observe(id, 3, 320, now.Add(40*time.Millisecond), true)
	}
	got := w.Snapshot()
	if got.Received != 3072 || got.Lost != 1024 || got.ExpectedForLoss != 4096 || got.MOS == nil {
		t.Fatalf("quality lost while retiring old sources: %+v", got)
	}
	if len(w.streams) > 32 {
		t.Fatalf("retained %d source histories after SSRC churn", len(w.streams))
	}
}

func TestSingletonStreamsDoNotMakeLossMeasurable(t *testing.T) {
	var w Window
	now := time.Unix(1, 0)
	w.Observe(1, 10, 160, now, true)
	w.Observe(2, 20, 320, now, true)
	var totals Aggregate
	totals.Add(w.Snapshot())
	got := totals.Metrics()
	if got.Received != 2 || got.LossPercent != nil || got.LossWindows != 0 || got.Windows != 1 {
		t.Fatalf("singleton streams must not imply zero loss: %+v", got)
	}
}
