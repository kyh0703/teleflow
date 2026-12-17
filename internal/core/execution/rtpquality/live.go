package rtpquality

import (
	"math"
	"time"
)

const liveSequenceBlocks = 1 + (maxSequenceGap+63)/64

type LiveStream struct {
	first, last      int64
	expected, unique int64
	highest          uint16
	seen             sequenceHistory
	jitter           liveJitter
}

type sequenceHistory [liveSequenceBlocks]sequenceBlock

type sequenceBlock struct {
	index int64
	mask  uint64
}

type liveJitter struct {
	clockHz   int
	prevNS    int64
	ms        float64
	prevTicks uint32
	hasPrev   bool
	measured  bool
}

func (s *LiveStream) Observe(sequence uint16, ticks uint32, arrivalNS int64, clockHz int) bool {
	delta := int64(int16(sequence - s.highest))
	if s.last == 0 || delta > maxSequenceGap || delta < -maxSequenceGap {
		s.first = s.last + 1
		delta = 1
		s.jitter = liveJitter{}
	}
	n := s.last + delta
	if n < s.first || !s.seen.markNew(n) {
		return false
	}
	if n > s.first {
		if s.last == s.first {
			s.expected++
			s.unique++
		}
		s.expected += max(delta, 0)
		s.unique++
	}
	if delta > 0 {
		s.last, s.highest = n, sequence
	}
	s.jitter.observe(ticks, arrivalNS, clockHz)
	return true
}

func (s *LiveStream) BreakContinuity() {
	*s = LiveStream{expected: s.expected, unique: s.unique}
}

func (s *LiveStream) LossCounts() (lost, expected int) {
	return int(s.expected - s.unique), int(s.expected)
}

func (h *sequenceHistory) markNew(n int64) bool {
	index := n / 64
	block := &h[index%liveSequenceBlocks]
	if block.index != index {
		*block = sequenceBlock{index: index}
	}
	bit := uint64(1) << (n % 64)
	if block.mask&bit != 0 {
		return false
	}
	block.mask |= bit
	return true
}

func (j *liveJitter) observe(ticks uint32, arrivalNS int64, clockHz int) {
	if clockHz <= 0 {
		j.hasPrev = false
		return
	}
	if j.clockHz != clockHz {
		*j = liveJitter{clockHz: clockHz}
	}
	if j.hasPrev {
		arrivalMS := float64(arrivalNS-j.prevNS) / float64(time.Millisecond)
		sentMS := float64(int32(ticks-j.prevTicks)) * 1000 / float64(clockHz)
		j.ms += (math.Abs(arrivalMS-sentMS) - j.ms) / 16
		j.measured = true
	}
	j.prevNS, j.prevTicks, j.hasPrev = arrivalNS, ticks, true
}

func (s *LiveStream) Quality() (lossPercent, jitterMS *float64) {
	if s.expected != 0 {
		loss := 100 * float64(s.expected-s.unique) / float64(s.expected)
		lossPercent = &loss
	}
	if s.jitter.measured {
		jitter := s.jitter.ms
		jitterMS = &jitter
	}
	return lossPercent, jitterMS
}
