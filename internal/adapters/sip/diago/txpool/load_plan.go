package txpool

import (
	"errors"
	"fmt"
	"time"

	"teleflow/internal/core/execution/domain"
)

type callSchedule struct {
	CallTxPool
	LoadState
	target     loadTarget
	next       int
	active     int
	last       time.Time
	pauseStart time.Time
	stageEnd   time.Time
	end        time.Time
	thresholds bool
}

func (s *callSchedule) initialize(now time.Time) error {
	if s.MaxTotal <= 0 || s.MaxTotal > domain.MaxStartPoolCalls {
		s.MaxTotal = domain.MaxStartPoolCalls
	}
	if s.Max > s.MaxTotal {
		return fmt.Errorf("planned calls exceed limit of %d", s.MaxTotal)
	}
	p := s.Plan
	if p == nil {
		return nil
	}
	s.thresholds = p.MinASR > 0 || p.MaxPDDMS > 0 || p.MaxLossPercent != nil || p.MaxFailures > 0
	if s.thresholds && s.Sample == nil {
		return errors.New("pool thresholds require load samples")
	}
	if p.DurationSeconds > 0 {
		s.end = now.Add(time.Duration(p.DurationSeconds) * time.Second)
	}
	if len(p.Stages) > 0 {
		for i, stage := range p.Stages {
			if stage.Seconds <= 0 || stage.CPS <= 0 || stage.Concurrent <= 0 {
				return fmt.Errorf("load stage %d requires positive seconds, CPS and concurrency", i+1)
			}
		}
		s.stageEnd = now
	}
	return nil
}

func (s *callSchedule) publish() {
	if s.OnState != nil {
		s.OnState(s.LoadState)
	}
}

func (s *callSchedule) drain(reason string) {
	s.Paused, s.Draining, s.StopReason = false, true, reason
	s.publish()
}

func (s *callSchedule) setTarget(target loadTarget) {
	target.concurrency = min(target.concurrency, s.Planned)
	if s.target != target {
		s.target = target
		if s.Control != nil && s.Control.onChange != nil {
			s.Control.onChange(target.cps, target.concurrency)
		}
	}
}

func (s *callSchedule) apply(change loadUpdate) error {
	switch change.action {
	case "pause":
		if !s.Paused {
			s.pauseStart = time.Now()
			s.Paused = true
		}
	case "resume":
		if s.Paused {
			delay := time.Since(s.pauseStart)
			for _, clock := range []*time.Time{&s.last, &s.stageEnd, &s.end} {
				if !clock.IsZero() {
					*clock = clock.Add(delay)
				}
			}
			s.Paused = false
		}
	case "drain":
		s.drain("manual drain")
		return nil
	case "total":
		if change.value < max(1, s.next) || change.value > s.MaxTotal {
			return fmt.Errorf("total calls must be between %d and %d", max(1, s.next), s.MaxTotal)
		}
		if change.value > s.Planned && s.ValidateTotal != nil {
			if err := s.ValidateTotal(change.value); err != nil {
				return err
			}
		}
		s.Planned = change.value
		s.setTarget(s.target)
		if s.Planned == s.next {
			s.drain("call limit reached")
			return nil
		}
	default:
		if change.target.concurrency > s.Planned {
			return fmt.Errorf("concurrency cannot exceed %d planned calls", s.Planned)
		}
		s.setTarget(change.target)
		return nil
	}
	s.publish()
	return nil
}

func (s *callSchedule) advance(now time.Time) bool {
	if !s.end.IsZero() && !now.Before(s.end) {
		s.drain("duration reached")
		return false
	}
	if s.stageEnd.IsZero() || now.Before(s.stageEnd) {
		return true
	}
	for !now.Before(s.stageEnd) {
		if s.Stage == len(s.Plan.Stages) {
			if !s.Plan.Repeat {
				s.drain("stages completed")
				return false
			}
			s.Stage = 0
		}
		stage := s.Plan.Stages[s.Stage]
		s.stageEnd = s.stageEnd.Add(time.Duration(stage.Seconds) * time.Second)
		s.Stage++
	}
	stage := s.Plan.Stages[s.Stage-1]
	s.last = time.Time{}
	target := loadTarget{stage.CPS, stage.Concurrent}
	if s.Control != nil {
		target.cps = min(target.cps, s.Control.limit.cps)
		target.concurrency = min(target.concurrency, s.Control.limit.concurrency)
	}
	s.setTarget(target)
	s.publish()
	return true
}

func (s *callSchedule) wait(now time.Time) time.Duration {
	wait := time.Duration(-1)
	if s.thresholds && s.active > 0 {
		wait = 250 * time.Millisecond
	}
	if s.Paused {
		return wait
	}
	if s.active < s.target.concurrency {
		interval := max(time.Second/time.Duration(s.target.cps), time.Nanosecond)
		remaining := interval - now.Sub(s.last)
		if remaining <= 0 {
			if s.Reserve == nil {
				return 0
			}
			remaining = s.Reserve(s.next, now)
		}
		if remaining >= 0 && (wait < 0 || remaining < wait) {
			wait = remaining
		}
	}
	for _, deadline := range []time.Time{s.stageEnd, s.end} {
		if !deadline.IsZero() && (wait < 0 || deadline.Sub(now) < wait) {
			wait = deadline.Sub(now)
		}
	}
	return wait
}

func (s *callSchedule) checkThresholds() error {
	if !s.thresholds || s.next == 0 {
		return nil
	}
	sample := s.Sample()
	p := s.Plan
	minimum := max(1, p.MinSamples)
	var err error
	switch {
	case p.MaxFailures > 0 && sample.ConsecutiveFailures >= p.MaxFailures:
		err = fmt.Errorf("consecutive failures reached %d", p.MaxFailures)
	case p.MinASR > 0 && sample.Resolved >= minimum && 100*float64(sample.Answered)/float64(sample.Resolved) < p.MinASR:
		err = fmt.Errorf("ASR below %g%% (%d/%d resolved)", p.MinASR, sample.Answered, sample.Resolved)
	case p.MaxPDDMS > 0 && sample.PDDSamples >= minimum && sample.PDDMS > float64(p.MaxPDDMS):
		err = fmt.Errorf("mean PDD %.2f ms exceeds %d ms", sample.PDDMS, p.MaxPDDMS)
	case p.MaxLossPercent != nil && sample.RTPSamples >= minimum && sample.LossPercent > *p.MaxLossPercent:
		err = fmt.Errorf("RTP loss %.2f%% exceeds %g%%", sample.LossPercent, *p.MaxLossPercent)
	}
	if err != nil {
		s.drain(err.Error())
	}
	return err
}
