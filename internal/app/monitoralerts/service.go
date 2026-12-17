package monitoralerts

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"teleflow/internal/config"
)

type Service struct {
	path      string
	transport http.RoundTripper
	mu        sync.Mutex
	recent    []attempt
}

type attempt struct {
	kind, runID string
	started     time.Time
	cancel      context.CancelFunc
}

func New() *Service {
	s := &Service{transport: newTransport(net.DefaultResolver.LookupNetIP, (&net.Dialer{}).DialContext)}
	if dir, err := config.WorkspaceDir(); err == nil {
		s.path = filepath.Join(dir, "monitor-alerts.json")
	}
	return s
}

func (s *Service) Test(ctx context.Context) error {
	return s.deliver(ctx, "test", "", "Test alert", time.Now())
}

func (s *Service) Send(ctx context.Context, kind, runID string, at int64) error {
	var label string
	switch kind {
	case "schedule":
		label = "Scheduled check failed"
	case "registration":
		label = "SIP registration issue"
	case "media":
		label = "Media quality issue"
	case "failover":
		label = "PBX failover"
	default:
		return errors.New("invalid monitor alert kind")
	}
	if len(runID) > 256 || at <= 0 || at > 253402300799999 {
		return errors.New("invalid monitor alert event")
	}
	return s.deliver(ctx, kind, runID, label, time.UnixMilli(at))
}

func (s *Service) reserve(kind, runID string, cancel context.CancelFunc) (destination, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	d, err := s.load()
	if err != nil || !d.Enabled {
		if err == nil && kind == "test" {
			err = errors.New("monitor alerts disabled")
		}
		return destination{}, err
	}
	now := time.Now()
	s.recent = slices.DeleteFunc(s.recent, func(a attempt) bool { return now.Sub(a.started) >= time.Minute })
	for _, a := range s.recent {
		if kind != "test" && kind == a.kind && runID == a.runID {
			return destination{}, nil
		}
	}
	if len(s.recent) >= 10 {
		return destination{}, errors.New("monitor alert rate limit exceeded")
	}
	s.recent = append(s.recent, attempt{kind, runID, now, cancel})
	return d, nil
}

func (s *Service) deliver(ctx context.Context, kind, runID, label string, at time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, deliveryTimeout)
	defer cancel()
	d, err := s.reserve(kind, runID, cancel)
	if err != nil || !d.Enabled {
		return err
	}
	body, err := payload(d.Provider, kind, label, at.UTC().Format(time.RFC3339))
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, d.Endpoint, bytes.NewReader(body))
	if err != nil {
		return errSettings
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := s.transport.RoundTrip(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("monitor alert connection failed")
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return errors.New("monitor alert rejected")
	}
	return nil
}

func payload(provider, kind, label, at string) ([]byte, error) {
	if provider == "generic" {
		return json.Marshal(struct {
			Kind string `json:"kind"`
			At   string `json:"at"`
		}{kind, at})
	}
	text := "TeleFlow: " + label + " · " + at
	if provider == "slack" {
		return json.Marshal(map[string]string{"text": text})
	}
	return json.Marshal(map[string]any{
		"type": "message",
		"attachments": []any{map[string]any{
			"contentType": "application/vnd.microsoft.card.adaptive",
			"content": map[string]any{
				"type":    "AdaptiveCard",
				"version": "1.2",
				"body":    []any{map[string]any{"type": "TextBlock", "text": text, "wrap": true}},
			},
		}},
	})
}
