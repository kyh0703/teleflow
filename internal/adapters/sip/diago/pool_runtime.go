package diago

import (
	"sync/atomic"
	"time"

	"github.com/emiago/diago/media"

	"teleflow/internal/adapters/sip/diago/txpool"
	"teleflow/internal/core/execution/ports"
)

type poolTraffic struct {
	media.PacketObserver
	tx, rx atomic.Uint64
}

func (p *poolTraffic) Enabled() bool {
	return p.PacketObserver != nil && p.PacketObserver.Enabled()
}

func (p *poolTraffic) ObserveNetworkBytes(size int, sent bool) {
	if sent {
		p.tx.Add(uint64(size))
	} else {
		p.rx.Add(uint64(size))
	}
}

type poolResources struct {
	at             time.Time
	cpu            time.Duration
	traffic        *poolTraffic
	lastTx, lastRx uint64
}

func (m *poolLoadMeter) startResources(traffic *poolTraffic) {
	m.resources.traffic = traffic
	if traffic != nil {
		m.resources.lastTx = traffic.tx.Load()
		m.resources.lastRx = traffic.rx.Load()
	}
	m.sampleResources(m.start)
}

func (m *poolLoadMeter) sampleResources(now time.Time) {
	r := &m.resources
	elapsed := now.Sub(r.at)
	if elapsed <= 0 {
		return
	}
	if !r.at.IsZero() && r.traffic != nil {
		tx, rx := r.traffic.tx.Load(), r.traffic.rx.Load()
		sent, received := tx-r.lastTx, rx-r.lastRx
		m.current.TxBytes += sent
		m.current.RxBytes += received
		m.current.TxBps = float64(sent) * 8 / elapsed.Seconds()
		m.current.RxBps = float64(received) * 8 / elapsed.Seconds()
		m.current.NetworkMeasured = true
		r.lastTx, r.lastRx = tx, rx
	}
	cpu, peak, resident := processUsage()
	if !r.at.IsZero() && elapsed >= 100*time.Millisecond && peak > 0 && cpu >= r.cpu {
		m.current.CPUPercent = 100 * float64(cpu-r.cpu) / float64(elapsed)
	}
	m.current.RSSBytes, m.current.ResidentBytes = max(m.current.RSSBytes, peak, resident), resident
	r.at, r.cpu = now, cpu
}

func (m *poolLoadMeter) applyState(state txpool.LoadState, capacity int) {
	m.mu.Lock()
	m.current.Paused, m.current.Draining = state.Paused, state.Draining
	m.current.Stage, m.current.StopReason = state.Stage, state.StopReason
	m.current.Planned = state.Planned
	m.current.NotStarted = max(0, state.Planned-m.current.Started)
	m.current.MaxConcurrency = min(capacity, state.Planned)
	m.mu.Unlock()
	select {
	case m.changed <- struct{}{}:
	default:
	}
}

func (m *poolLoadMeter) thresholdSample() ports.PoolLoadSample {
	m.mu.Lock()
	defer m.mu.Unlock()
	sample := m.current
	sample.Codes = nil
	return sample
}
