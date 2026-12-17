package diago

import (
	"context"
	"errors"
	"maps"
	"sync"
	"time"

	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
	"teleflow/internal/pkg/eventhandler"
)

type poolLoadMeter struct {
	mu           sync.Mutex
	current      ports.PoolLoadSample
	changed      chan struct{}
	failures     chan struct{}
	start        time.Time
	previous     time.Time
	lastStarted  int
	lastInvites  int
	lastAnswered int
	resources    poolResources
	calls        map[string]*poolWireCall
	pddUS        int64
	talkUS       int64
	rtpLost      int64
	rtpExpected  int64
}

func newPoolLoadMeter(initial ports.PoolLoadSample, now time.Time) *poolLoadMeter {
	initial.Codes = maps.Clone(initial.Codes)
	return &poolLoadMeter{current: initial, changed: make(chan struct{}, 1), failures: make(chan struct{}, 1), start: now, previous: now}
}

func (m *poolLoadMeter) setTarget(cps, concurrency int) {
	m.mu.Lock()
	m.current.TargetCPS, m.current.TargetConcurrency = cps, concurrency
	m.mu.Unlock()
	select {
	case m.changed <- struct{}{}:
	default:
	}
}

func (m *poolLoadMeter) begin() {
	m.mu.Lock()
	m.current.Started++
	m.current.NotStarted = max(0, m.current.Planned-m.current.Started)
	m.current.Active++
	m.current.PeakActive = max(m.current.PeakActive, m.current.Active)
	m.mu.Unlock()
}

func (m *poolLoadMeter) end(err error) {
	m.endCall("", err)
}

func (m *poolLoadMeter) endCall(sipID string, err error) {
	canceled := errors.Is(err, context.Canceled)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.current.Active--
	switch {
	case err == nil:
		m.current.Succeeded++
		m.current.ConsecutiveFailures = 0
	case canceled:
		m.current.Canceled++
	default:
		m.current.ConsecutiveFailures++
		select {
		case m.failures <- struct{}{}:
		default:
		}
		if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, eventhandler.ErrTimeout) || errors.Is(err, sip.ErrTransactionTimeout) {
			m.current.TimedOut++
		} else {
			m.current.Failed++
		}
	}
	if call := m.calls[sipID]; call != nil {
		if !canceled {
			if !call.resolved && (err != nil || call.challenge != 0) {
				m.resolveInvite(sipID, call, call.challenge)
			}
			if err != nil {
				m.current.LastFailedCallID = sipID
			}
		}
		if call.connected {
			m.current.Connected--
		}
		delete(m.calls, sipID)
	}
}

func (m *poolLoadMeter) snapshot() ports.PoolLoadSample {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.snapshotLocked()
}

func (m *poolLoadMeter) snapshotLocked() ports.PoolLoadSample {
	sample := m.current
	sample.Codes = maps.Clone(sample.Codes)
	return sample
}

func (m *poolLoadMeter) sample(now time.Time, final bool) ports.PoolLoadSample {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.current.ElapsedMS = now.Sub(m.start).Milliseconds()
	m.current.Final = final
	window := max(now.Sub(m.previous), min(time.Second, now.Sub(m.start)))
	if window > 0 {
		seconds := window.Seconds()
		m.current.CPS = float64(m.current.Started-m.lastStarted) / seconds
		m.current.InviteCPS = float64(m.current.Invites-m.lastInvites) / seconds
		m.current.AnswerCPS = float64(m.current.Answered-m.lastAnswered) / seconds
	}
	m.previous, m.lastStarted = now, m.current.Started
	m.lastInvites, m.lastAnswered = m.current.Invites, m.current.Answered
	m.sampleResources(now)
	return m.snapshotLocked()
}

func (m *poolLoadMeter) publish(emitter ports.EventEmitter, initial ports.PoolLoadSample, done <-chan struct{}) {
	if emitter == nil {
		<-done
		return
	}
	emit := func(sample ports.PoolLoadSample) {
		emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": sample})
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	emit(initial)
	var burst *time.Timer
	var flush <-chan time.Time
	emitSnapshot := func() {
		sample := m.snapshot()
		sample.ElapsedMS = time.Since(m.start).Milliseconds()
		emit(sample)
	}
	for {
		select {
		case <-done:
			emit(m.sample(time.Now(), true))
			return
		case <-m.changed:
			emitSnapshot()
		case <-m.failures:
			if flush == nil {
				const interval = 80 * time.Millisecond
				if burst == nil {
					burst = time.NewTimer(interval)
					defer burst.Stop()
				} else {
					burst.Reset(interval)
				}
				flush = burst.C
			}
		case <-flush:
			flush = nil
			emitSnapshot()
		case <-ticker.C:
			emit(m.sample(time.Now(), false))
		}
	}
}
