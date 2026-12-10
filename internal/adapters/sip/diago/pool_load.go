package diago

import (
	"context"
	"errors"
	"sync"
	"time"

	"teleflow/internal/core/execution/ports"
)

type poolLoadMeter struct {
	mu          sync.Mutex
	id          string
	target      int
	start       time.Time
	previous    time.Time
	lastStarted int
	started     int
	active      int
	peak        int
	failed      int
}

func newPoolLoadMeter(id string, target int, now time.Time) *poolLoadMeter {
	return &poolLoadMeter{id: id, target: target, start: now, previous: now}
}

func (m *poolLoadMeter) begin() {
	m.mu.Lock()
	m.started++
	m.active++
	m.peak = max(m.peak, m.active)
	m.mu.Unlock()
}

func (m *poolLoadMeter) end(err error) {
	m.mu.Lock()
	m.active--
	if err != nil && !errors.Is(err, context.Canceled) {
		m.failed++
	}
	m.mu.Unlock()
}

func (m *poolLoadMeter) sample(now time.Time, final bool) ports.PoolLoadSample {
	m.mu.Lock()
	defer m.mu.Unlock()
	v := ports.PoolLoadSample{
		PoolID: m.id, ElapsedMS: now.Sub(m.start).Milliseconds(), TargetCPS: m.target,
		Started: m.started, Active: m.active, PeakActive: m.peak, Failed: m.failed, Final: final,
	}
	window := max(now.Sub(m.previous), min(time.Second, now.Sub(m.start)))
	if window > 0 {
		v.CPS = float64(m.started-m.lastStarted) / window.Seconds()
	}
	m.previous, m.lastStarted = now, m.started
	return v
}

func (m *poolLoadMeter) publish(emitter ports.EventEmitter, done <-chan struct{}) {
	if emitter == nil {
		<-done
		return
	}
	emit := func(at time.Time, final bool) {
		emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": m.sample(at, final)})
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: m.id, TargetCPS: m.target}})
	for {
		select {
		case <-done:
			emit(time.Now(), true)
			return
		case <-ticker.C:
			emit(time.Now(), false)
		}
	}
}
