package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"golang.org/x/term"
	"teleflow/internal/core/execution/ports"
)

type liveMonitor struct {
	out     io.Writer
	poolID  string
	runner  scenarioRunner
	cancel  context.CancelFunc
	stop    context.CancelFunc
	done    chan struct{}
	started time.Time
	pool    atomic.Pointer[ports.PoolLoadSample]
	call    liveCall
}

type liveKeyReader func([]byte) (int, error)

func startLive(ctx context.Context, in *os.File, out io.Writer, poolID string, runner scenarioRunner, cancel context.CancelFunc) (*liveMonitor, error) {
	if out == nil {
		return nil, errors.New("live output is required")
	}
	var keys liveKeyReader
	var raw *term.State
	var fd int
	if in != nil && term.IsTerminal(int(in.Fd())) {
		fd = int(in.Fd())
		var err error
		raw, err = term.MakeRaw(fd)
		if err != nil {
			return nil, fmt.Errorf("enable live controls: %w", err)
		}
		keys, err = openLiveKeys(fd)
		if err != nil {
			_ = term.Restore(fd, raw)
			return nil, fmt.Errorf("configure live controls: %w", err)
		}
	}
	ctx, stop := context.WithCancel(ctx)
	m := &liveMonitor{out: out, poolID: poolID, runner: runner, cancel: cancel, stop: stop, done: make(chan struct{}), started: time.Now()}
	go func() {
		defer close(m.done)
		if raw != nil {
			defer runtime.KeepAlive(in)
			defer term.Restore(fd, raw)
		}
		m.run(ctx, keys)
	}()
	return m, nil
}

func (m *liveMonitor) observe(sample ports.PoolLoadSample) {
	if m.poolID == "" || sample.PoolID != m.poolID {
		return
	}
	for {
		prev := m.pool.Load()
		if prev != nil && prev.Final {
			return
		}
		if m.pool.CompareAndSwap(prev, &sample) {
			return
		}
	}
}

func (m *liveMonitor) close() {
	m.stop()
	<-m.done
	sep := " | "
	if f, ok := m.out.(*os.File); ok && term.IsTerminal(int(f.Fd())) {
		sep = "\n"
	}
	_, _ = io.WriteString(m.out, m.summary(sep, true)+"\n")
}

func (m *liveMonitor) run(ctx context.Context, keys liveKeyReader) {
	var input <-chan time.Time
	if keys != nil {
		poll := time.NewTicker(50 * time.Millisecond)
		defer poll.Stop()
		input = poll.C
	}
	var screen bool
	if f, ok := m.out.(*os.File); ok && os.Getenv("TERM") != "dumb" && term.IsTerminal(int(f.Fd())) {
		var restore func()
		screen, restore = liveScreen(int(f.Fd()))
		if restore != nil {
			defer restore()
		}
	}
	interval := 10 * time.Second
	if screen {
		interval = time.Second
		_, _ = io.WriteString(m.out, "\x1b[?1049h")
		defer io.WriteString(m.out, "\x1b[?1049l")
	}
	refresh := time.NewTicker(interval)
	defer refresh.Stop()
	message := ""
	draw := func() error {
		if !screen {
			if s := m.pool.Load(); s != nil && s.Final {
				return nil
			}
			_, err := io.WriteString(m.out, m.summary(" | ", false)+"\n")
			return err
		}
		frame := "\x1b[H\x1b[J" + m.summary("\r\n", false)
		if keys != nil {
			frame += "\r\n\r\n"
			if m.poolID != "" {
				frame += "[+/-] CPS   [p] pause/resume   [d] drain   "
			}
			frame += "[q] stop"
		}
		if message != "" {
			frame += "\r\n" + message
		}
		_, err := io.WriteString(m.out, frame)
		return err
	}
	if screen && draw() != nil {
		m.cancel()
		return
	}
	var buf [32]byte
	var previous *ports.PoolLoadSample
	var target ports.PoolLoadSample
	for {
		select {
		case <-ctx.Done():
			return
		case <-refresh.C:
			if draw() != nil {
				m.cancel()
				return
			}
			message = ""
		case <-input:
			n, err := keys(buf[:])
			if err != nil {
				m.cancel()
				return
			}
			if n == 0 {
				continue
			}
			if s := m.pool.Load(); s != nil && s != previous {
				previous, target = s, *s
			}
			for _, key := range buf[:n] {
				if ctx.Err() != nil {
					return
				}
				message = m.key(key, &target)
			}
		}
	}
}

func (m *liveMonitor) key(key byte, s *ports.PoolLoadSample) string {
	if key == 'q' || key == 'Q' || key == 3 {
		m.cancel()
		return "Stopping"
	}
	if m.poolID == "" || s.Final || s.Draining {
		return ""
	}
	const unavailable = "Pool control unavailable"
	switch key {
	case '+', '-':
		provider, ok := m.runner.(ports.PoolLoadProvider)
		if !ok || s.TargetCPS < 1 || s.TargetConcurrency < 1 {
			return unavailable
		}
		next := s.TargetCPS + 1
		if key == '-' {
			next = s.TargetCPS - 1
		}
		if next < 1 || next > s.MaxCPS {
			return "CPS limit reached"
		}
		set := provider.PoolLoadSetter(m.poolID)
		if set == nil || set(next, s.TargetConcurrency) != nil {
			return unavailable
		}
		s.TargetCPS = next
	case 'p', 'P', 'd', 'D':
		provider, ok := m.runner.(ports.PoolControlProvider)
		if !ok || s.PoolID == "" {
			return unavailable
		}
		action := "pause"
		if key == 'd' || key == 'D' {
			action = "drain"
		} else if s.Paused {
			action = "resume"
		}
		control := provider.PoolController(m.poolID)
		if control == nil || control(action, 0) != nil {
			return unavailable
		}
		s.Paused, s.Draining = action == "pause", action == "drain"
	}
	return ""
}

func (m *liveMonitor) summary(sep string, final bool) string {
	state := "LIVE"
	if final {
		state = "FINAL"
	}
	elapsed := time.Since(m.started).Truncate(time.Second)
	if m.poolID == "" {
		return m.call.summary(state, elapsed, sep)
	}
	s := m.pool.Load()
	if s == nil {
		return fmt.Sprintf("TeleFlow %s   elapsed %s   no pool sample", state, elapsed)
	}
	if s.Final {
		state = "FINAL"
	} else if !final {
		switch {
		case s.Draining:
			state = "DRAINING"
		case s.Paused:
			state = "PAUSED"
		}
	}
	var b strings.Builder
	fmt.Fprintf(&b, "TeleFlow %s   elapsed %s   started %d/%d planned", state, time.Duration(s.ElapsedMS)*time.Millisecond, s.Started, s.Planned)
	fmt.Fprintf(&b, "%sCPS      target %d   INVITE %s   answer %s", sep, s.TargetCPS, liveMetric(s.LoadMeasured, "%.1f", s.InviteCPS), liveMetric(s.LoadMeasured, "%.1f", s.AnswerCPS))
	fmt.Fprintf(&b, "%sCalls    connected %d   slots %d/%d   peak %d", sep, s.Connected, s.Active, s.TargetConcurrency, s.PeakActive)
	fmt.Fprintf(&b, "%sResults  success %d   error %d   timeout %d   canceled %d", sep, s.Succeeded, s.Failed, s.TimedOut, s.Canceled)
	fmt.Fprintf(&b, "%sQuality  ASR %s   mean PDD %s   RTP loss %s", sep,
		liveMetric(s.Resolved > 0, "%.1f%%", 100*float64(s.Answered)/float64(max(s.Resolved, 1))),
		liveMetric(s.PDDSamples > 0, "%.1f ms", s.PDDMS), liveMetric(s.RTPSamples > 0, "%.2f%%", s.LossPercent))
	rss := liveMetric(s.ResidentBytes > 0, "%.1f MiB", float64(s.ResidentBytes)/(1<<20))
	if s.ResidentBytes == 0 && s.RSSBytes > 0 {
		rss = fmt.Sprintf("%.1f MiB peak", float64(s.RSSBytes)/(1<<20))
	}
	fmt.Fprintf(&b, "%sHost     CPU %s   RSS %s   TX %s   RX %s", sep, liveMetric(s.RSSBytes > 0, "%.1f%%", s.CPUPercent), rss,
		liveMetric(s.NetworkMeasured, "%.2f Mb/s", s.TxBps/1e6), liveMetric(s.NetworkMeasured, "%.2f Mb/s", s.RxBps/1e6))
	return b.String()
}

func liveMetric(measured bool, format string, value float64) string {
	if !measured {
		return "-"
	}
	return fmt.Sprintf(format, value)
}
