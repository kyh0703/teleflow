package diago

import (
	"context"
	"errors"
	"math"
	"net/netip"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode"

	"teleflow/internal/core/execution/domain"
)

var deviceUser = regexp.MustCompile(`^[A-Za-z0-9_.!~*'()+#-]{1,128}$`)

type DeviceRegistry struct {
	mu       sync.Mutex
	sessions map[string]*deviceSession
	closed   bool
}

type deviceSession struct {
	mu      sync.Mutex
	status  DeviceStatus
	cancel  context.CancelFunc
	done    chan struct{}
	stopErr error
}

func (r *DeviceRegistry) Start(ctx context.Context, id string, req DeviceRequest) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || ctx.Err() != nil {
		return errors.New("canceled")
	}
	cfg, ok := deviceConfig(id, req)
	if !ok {
		return errors.New("invalid")
	}
	if previous := r.sessions[id]; previous != nil {
		select {
		case <-previous.done:
		default:
			return errors.New("active")
		}
	}
	if r.sessions == nil {
		r.sessions = make(map[string]*deviceSession)
	}
	ctx, cancel := context.WithCancel(ctx)
	session := &deviceSession{
		status: DeviceStatus{Phase: "registering", DeviceID: cfg.DN, Interval: req.Interval, Logs: []DeviceLog{}},
		cancel: cancel, done: make(chan struct{}),
	}
	r.sessions[id] = session
	go session.run(ctx, cfg)
	return nil
}

func (r *DeviceRegistry) Stop(id string) error {
	r.mu.Lock()
	session := r.sessions[id]
	r.mu.Unlock()
	if session == nil {
		return nil
	}
	session.stop()
	<-session.done
	return session.stopErr
}

func (r *DeviceRegistry) Snapshot() map[string]DeviceStatus {
	r.mu.Lock()
	defer r.mu.Unlock()
	result := make(map[string]DeviceStatus, len(r.sessions))
	for id, session := range r.sessions {
		session.mu.Lock()
		status := session.status
		status.Logs = slices.Clone(status.Logs)
		session.mu.Unlock()
		result[id] = status
	}
	return result
}

func (r *DeviceRegistry) Close() {
	r.mu.Lock()
	r.closed = true
	sessions := r.sessions
	r.mu.Unlock()
	for _, session := range sessions {
		session.stop()
	}
	for _, session := range sessions {
		<-session.done
	}
}

func (s *deviceSession) stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancel != nil {
		s.status.Phase = "stopping"
		s.cancel()
	}
}

func deviceConfig(id string, req DeviceRequest) (SipInstanceConfig, bool) {
	p := req.Profile
	cfg := SipInstanceConfig{
		ID: id, Kind: "trunk", DN: strings.TrimSpace(req.DeviceID), Register: true,
		RegisterAuth: req.Password != "", RegisterIntervalSeconds: req.Interval,
		AuthID: strings.TrimSpace(req.AuthID), AuthPassword: req.Password,
		PBXHost: strings.TrimSpace(p.Host), PBXPort: strconv.Itoa(p.Port), PBXTransport: normalizeTransport(p.Transport),
		WSPath: p.WSPath, TLSServerName: strings.TrimSpace(p.TLSServerName), TLSCAFile: strings.TrimSpace(p.TLSCAFile),
		TLSCertFile: strings.TrimSpace(p.TLSCertFile), TLSKeyFile: strings.TrimSpace(p.TLSKeyFile),
		NATBindIP: strings.TrimSpace(p.NATBindIP), NATSIPIP: strings.TrimSpace(req.NATSIPIP),
	}
	if strings.TrimSpace(id) == "" || strings.ContainsFunc(id, unicode.IsControl) || !deviceUser.MatchString(cfg.DN) || req.Interval < 1 || int64(req.Interval) > math.MaxUint32 ||
		cfg.AuthID != "" && !cfg.RegisterAuth || strings.ContainsAny(req.AuthID, "\"\\") || strings.ContainsFunc(req.AuthID, unicode.IsControl) || strings.ContainsFunc(req.Password, unicode.IsControl) {
		return cfg, false
	}
	if strings.HasPrefix(cfg.PBXHost, "[") && strings.HasSuffix(cfg.PBXHost, "]") && strings.Contains(cfg.PBXHost, ":") {
		cfg.PBXHost = cfg.PBXHost[1 : len(cfg.PBXHost)-1]
	}
	transport, err := configuredSIPTransport(cfg)
	if err != nil || strings.TrimSpace(p.Transport) == "" || p.Port < 1 || p.Port > 65535 || !validPBXHost(cfg.PBXHost) {
		return cfg, false
	}
	if domain.IsWebSocketTransport(transport) {
		cfg.WSPath, err = domain.NormalizeWebSocketPath(cfg.WSPath)
		if err != nil {
			return cfg, false
		}
	} else if cfg.WSPath != "" {
		return cfg, false
	}
	if secureSIPTransport(transport) {
		if (cfg.TLSCertFile == "") != (cfg.TLSKeyFile == "") || !validPBXHost(sipTLSServerName(cfg)) {
			return cfg, false
		}
	} else if cfg.TLSCertFile != "" || cfg.TLSKeyFile != "" || cfg.TLSCAFile != "" || cfg.TLSServerName != "" {
		return cfg, false
	}
	for _, field := range []*string{&cfg.NATBindIP, &cfg.NATSIPIP} {
		if *field == "" {
			continue
		}
		addr, err := netip.ParseAddr(*field)
		if err != nil || !validPBXIP(addr) {
			return cfg, false
		}
		*field = addr.Unmap().String()
	}
	if value := strings.TrimSpace(req.NATSIPPort); value != "" {
		port, err := strconv.ParseUint(value, 10, 16)
		if err != nil || port == 0 || cfg.NATSIPIP == "" {
			return cfg, false
		}
		cfg.NATSIPPort = int(port)
	}
	return cfg, true
}
