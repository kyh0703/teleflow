package livecapture

import (
	"context"
	"crypto/rand"
	"errors"
	"net/netip"
	"slices"
	"sync"
	"time"
)

type Service struct {
	mu      sync.Mutex
	source  Source
	current *session
	closed  bool
}

type session struct {
	mu        sync.Mutex
	cancel    context.CancelFunc
	done      chan struct{}
	state     Snapshot
	address   netip.Addr
	sipPort   int
	rtpStart  int
	rtpEnd    int
	next      int
	streams   map[streamKey]int
	media     mediaIndex
	quality   map[flowKey]*streamQuality
	stoppedAt time.Time
}

func New(source Source) *Service {
	return &Service{source: source}
}

func (s *Service) Start(parent context.Context, cfg Config) (Snapshot, error) {
	if err := s.source.Validate(cfg); err != nil {
		return Snapshot{}, err
	}
	address, err := netip.ParseAddr(cfg.Address)
	if err != nil {
		return Snapshot{}, errors.New("capture requires a single IP address")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || parent.Err() != nil {
		return Snapshot{}, errors.New("live capture is shutting down")
	}
	if s.current != nil {
		select {
		case <-s.current.done:
		default:
			return Snapshot{}, errors.New("another capture is already active")
		}
	}
	ctx, cancel := context.WithTimeout(parent, time.Duration(cfg.Duration+20)*time.Second)
	initial := Snapshot{ID: rand.Text(), State: "connecting", SIP: []Message{}, RTP: []Stream{}}
	current := &session{cancel: cancel, done: make(chan struct{}), state: initial, address: address,
		sipPort: cfg.SIPPort, rtpStart: cfg.RTPStart, rtpEnd: cfg.RTPEnd}
	s.current = current
	go current.run(ctx, s.source, cfg)
	return initial, nil
}

func (s *session) run(ctx context.Context, source Source, cfg Config) {
	defer close(s.done)
	defer s.cancel()
	err := source.Run(ctx, cfg, func() {
		s.mu.Lock()
		s.state.State = "running"
		s.mu.Unlock()
	}, s.record)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stoppedAt = time.Now()
	switch {
	case errors.Is(ctx.Err(), context.Canceled):
		s.state.State = "stopped"
	case errors.Is(ctx.Err(), context.DeadlineExceeded):
		s.state.State, s.state.Error = "failed", "remote capture did not finish within its time limit"
	case err != nil:
		s.state.State, s.state.Error = "failed", err.Error()
	case s.state.State == "connecting":
		s.state.State, s.state.Error = "failed", "remote capture exited before startup"
	default:
		s.state.State = "completed"
	}
}

func (s *session) snapshot() Snapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := s.state
	if s.next == 0 {
		out.SIP = slices.Clone(out.SIP)
	} else {
		out.SIP = slices.Concat(out.SIP[s.next:], out.SIP[:s.next])
	}
	out.RTP = slices.Clone(out.RTP)
	for key, i := range s.streams {
		if q := s.quality[key.flowKey]; q != nil {
			out.RTP[i].LossPercent, out.RTP[i].JitterMS = q.Quality()
		}
	}
	s.addDiagnostics(&out)
	return out
}

func (s *Service) Active() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.current == nil {
		return false
	}
	select {
	case <-s.current.done:
		return false
	default:
		return true
	}
}

func (s *Service) Snapshot() Snapshot {
	s.mu.Lock()
	current := s.current
	s.mu.Unlock()
	if current == nil {
		return Snapshot{State: "idle", SIP: []Message{}, RTP: []Stream{}}
	}
	return current.snapshot()
}

func (s *Service) Stop(id string) (Snapshot, error) {
	s.mu.Lock()
	current := s.current
	s.mu.Unlock()
	if current == nil || current.state.ID != id {
		return Snapshot{}, errors.New("capture ID does not match the current session")
	}
	current.cancel()
	<-current.done
	return current.snapshot(), nil
}

func (s *Service) Close() {
	s.mu.Lock()
	s.closed = true
	current := s.current
	s.current = nil
	s.mu.Unlock()
	if current != nil {
		current.cancel()
		<-current.done
	}
}
