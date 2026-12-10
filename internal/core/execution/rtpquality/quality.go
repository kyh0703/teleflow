package rtpquality

import (
	"math"
	"time"
)

const (
	rtpTicksPerMS  = 8
	minMOSPackets  = 20
	maxSequenceGap = 3000
)

type Sample struct {
	Received        int      `json:"received"`
	Lost            int      `json:"lost"`
	ExpectedForLoss int      `json:"expectedForLoss"`
	JitterMS        *float64 `json:"jitterMs"`
	MOS             *float64 `json:"mos"`
}

type Metrics struct {
	Windows       int      `json:"windows"`
	LossWindows   int      `json:"lossWindows"`
	JitterWindows int      `json:"jitterWindows"`
	MOSWindows    int      `json:"mosWindows"`
	Received      int      `json:"received"`
	Lost          int      `json:"lost"`
	LossPercent   *float64 `json:"lossPercent"`
	JitterMS      *float64 `json:"jitterMs"`
	MOS           *float64 `json:"mos"`
}

type Aggregate struct {
	stats           Metrics
	expectedForLoss int
}

func (a *Aggregate) Add(sample Sample) {
	a.stats.Windows++
	a.stats.Received += sample.Received
	a.stats.Lost += sample.Lost
	if sample.ExpectedForLoss > 0 {
		a.stats.LossWindows++
		a.expectedForLoss += sample.ExpectedForLoss
	}
	if sample.JitterMS != nil {
		a.stats.JitterWindows++
		if a.stats.JitterMS == nil || *sample.JitterMS > *a.stats.JitterMS {
			a.stats.JitterMS = sample.JitterMS
		}
	}
	if sample.MOS != nil {
		a.stats.MOSWindows++
		if a.stats.MOS == nil || *sample.MOS < *a.stats.MOS {
			a.stats.MOS = sample.MOS
		}
	}
}

func (a *Aggregate) Metrics() Metrics {
	stats := a.stats
	if a.expectedForLoss != 0 {
		loss := 100 * float64(stats.Lost) / float64(a.expectedForLoss)
		stats.LossPercent = &loss
	}
	return stats
}

type Window struct {
	streams map[uint32]*stream
	closed  Aggregate
}

type stream struct {
	first, max int64
	seen       map[int64]struct{}
	prev       time.Time
	prevTicks  uint32
	audio      int
	jitter     float64
}

func (w *Window) Observe(ssrc uint32, sequence uint16, ticks uint32, at time.Time, audio bool) {
	if w.streams == nil {
		w.streams = make(map[uint32]*stream)
	}
	s := w.streams[ssrc]
	n := int64(sequence)
	if s != nil {
		delta := int64(int16(sequence - uint16(s.max)))
		n = s.max + delta
		if n < s.first {
			return
		}
		if _, duplicate := s.seen[n]; duplicate {
			return
		}
		if delta > maxSequenceGap {
			w.closed.Add(s.snapshot())
			s = nil
		}
	}
	if s == nil {
		s = &stream{first: n, max: n, seen: make(map[int64]struct{})}
		w.streams[ssrc] = s
	}
	s.seen[n] = struct{}{}
	s.max = max(s.max, n)
	if audio {
		s.audio++
		if !s.prev.IsZero() {
			arrivalMS := float64(at.Sub(s.prev)) / float64(time.Millisecond)
			sentMS := float64(int32(ticks-s.prevTicks)) / rtpTicksPerMS
			s.jitter += (math.Abs(arrivalMS-sentMS) - s.jitter) / 16
		}
		s.prev, s.prevTicks = at, ticks
	}
}

func (w *Window) Snapshot() Sample {
	result := w.closed
	for _, s := range w.streams {
		result.Add(s.snapshot())
	}
	return Sample{
		Received: result.stats.Received, Lost: result.stats.Lost, ExpectedForLoss: result.expectedForLoss,
		JitterMS: result.stats.JitterMS, MOS: result.stats.MOS,
	}
}

func (s *stream) snapshot() Sample {
	if s.audio == 0 {
		return Sample{}
	}
	expected := int(s.max-s.first) + 1
	stats := Sample{Received: len(s.seen), Lost: expected - len(s.seen)}
	if expected > 1 {
		stats.ExpectedForLoss = expected
	}
	if s.audio > 1 {
		jitter := s.jitter
		stats.JitterMS = &jitter
	}
	if s.audio >= minMOSPackets {
		loss := 100 * float64(stats.Lost) / float64(expected)
		r := max(0, 93.2-95*loss/(loss+25.1))
		mos := 1 + 0.035*r + 0.000007*r*(r-60)*(100-r)
		stats.MOS = &mos
	}
	return stats
}
