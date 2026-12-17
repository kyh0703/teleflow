package rtpquality

import "testing"

func TestLiveStreamCountsClocklessPacketsOnceAcrossWrap(t *testing.T) {
	var s LiveStream
	s.Observe(65534, 0, 0, 0)
	s.Observe(65534, 0, 1e6, 0)
	if loss, jitter := s.Quality(); loss != nil || jitter != nil {
		t.Fatal("a repeated singleton does not establish quality")
	}
	s.Observe(2, 0, 80e6, 0)
	initial, jitter := s.Quality()
	requireLiveMetric(t, "initial loss", initial, 60)
	if jitter != nil {
		t.Fatal("measured jitter without a clock")
	}
	for _, seq := range []uint16{0, 65535, 0, 65533} {
		s.Observe(seq, 0, 85e6, 0)
	}
	loss, _ := s.Quality()
	requireLiveMetric(t, "loss after reordering", loss, 20)
	requireLiveMetric(t, "prior snapshot loss", initial, 60)
}

func TestLiveStreamJitterUsesNegotiatedClockInArrivalOrder(t *testing.T) {
	var s LiveStream
	s.Observe(65534, 0xfffffc40, 0, 48000)
	s.Observe(0, 960, 40e6, 48000)
	s.Observe(65535, 0, 48e6, 48000)
	s.Observe(0, 960, 49e6, 48000)
	s.Observe(2, 2880, 83e6, 48000)
	loss, jitter := s.Quality()
	requireLiveMetric(t, "loss", loss, 20)
	requireLiveMetric(t, "jitter (ms)", jitter, 3.203125)
}

func TestLiveStreamDoesNotCompareUnrelatedClocks(t *testing.T) {
	var s LiveStream
	s.Observe(10, 0, 0, 8000)
	s.Observe(11, 90000, 20e6, 0)
	s.Observe(12, 160, 40e6, 8000)
	if _, jitter := s.Quality(); jitter != nil {
		t.Fatal("compared timestamps across an unknown clock")
	}
	s.Observe(13, 320, 76_500_000, 8000)
	s.Observe(14, 320, 80e6, 0)
	_, measured := s.Quality()
	requireLiveMetric(t, "last measured jitter (ms)", measured, 1.03125)
	s.Observe(15, 10000, 100e6, 48000)
	if _, jitter := s.Quality(); jitter != nil {
		t.Fatal("reused a jitter estimate from a different clock")
	}
	s.Observe(16, 10960, 120e6, 48000)
	loss, jitter := s.Quality()
	requireLiveMetric(t, "mixed payload loss", loss, 0)
	requireLiveMetric(t, "new clock jitter (ms)", jitter, 0)
	requireLiveMetric(t, "prior snapshot jitter (ms)", measured, 1.03125)
}

func TestLiveStreamExcludesRestartGapsAndSingletonsFromLoss(t *testing.T) {
	var s LiveStream
	s.Observe(10, 0, 0, 8000)
	s.Observe(10000, 90000, 4e9, 8000)
	if loss, jitter := s.Quality(); loss != nil || jitter != nil {
		t.Fatal("unrelated singletons do not establish quality")
	}
	s.Observe(10002, 90320, 4040e6, 8000)
	s.Observe(200, 0, 10e9, 8000)
	s.Observe(201, 160, 10020e6, 8000)
	loss, jitter := s.Quality()
	requireLiveMetric(t, "one packet lost out of five", loss, 20)
	requireLiveMetric(t, "jitter after restart (ms)", jitter, 0)
}

func TestLiveStreamRetainsLossAcrossMultipleSequenceCycles(t *testing.T) {
	var s LiveStream
	for i := range 2 << 16 {
		if uint16(i) == 1 {
			continue
		}
		s.Observe(uint16(i), uint32(i*160), int64(i)*20e6, 8000)
	}
	loss, jitter := s.Quality()
	requireLiveMetric(t, "two lost packets in two cycles", loss, 100.0/65536)
	requireLiveMetric(t, "jitter (ms)", jitter, 0)
}

func TestLiveStreamObserveDoesNotAllocate(t *testing.T) {
	allocs := testing.AllocsPerRun(5, func() {
		var s LiveStream
		for i := range 4096 {
			s.Observe(uint16(i), uint32(i*160), int64(i)*20e6, 8000)
		}
	})
	if allocs != 0 {
		t.Fatalf("observing 4096 packets allocated %g times", allocs)
	}
}

func requireLiveMetric(t *testing.T, name string, got *float64, want float64) {
	t.Helper()
	if got == nil {
		t.Fatalf("%s unavailable, want %g", name, want)
	}
	if *got != want {
		t.Fatalf("%s = %g, want %g", name, *got, want)
	}
}
