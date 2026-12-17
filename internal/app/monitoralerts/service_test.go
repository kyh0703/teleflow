package monitoralerts

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (fn roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func serviceForTest(t *testing.T, fn roundTrip) *Service {
	t.Helper()
	return &Service{path: filepath.Join(t.TempDir(), "alerts.json"), transport: fn}
}

const endpoint = "https://example.com/post?sig=secret"

func TestDisabledAndPersistedSettings(t *testing.T) {
	s := serviceForTest(t, func(*http.Request) (*http.Response, error) {
		t.Fatal("disabled webhook sent")
		return nil, nil
	})
	checkDisabled := func() {
		t.Helper()
		if err := s.Send(t.Context(), "media", "id", 1234); err != nil {
			t.Fatal(err)
		}
		if err := s.Test(t.Context()); err == nil {
			t.Fatal("reported successful test without a destination")
		}
	}
	checkDisabled()
	settings, err := s.Save(true, "generic", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(s.path)
	if err != nil || (runtime.GOOS != "windows" && info.Mode().Perm()&0o077 != 0) {
		t.Fatalf("unprotected file: %v, %v", info, err)
	}
	s = &Service{path: s.path, transport: s.transport}
	loaded, err := s.Settings()
	if err != nil || loaded != settings || !loaded.Enabled || loaded.Provider != "generic" {
		t.Fatalf("wrong settings after restart: %v", err)
	}
	data, err := json.Marshal(loaded)
	if err != nil || strings.Contains(string(data), "example.com") || strings.Contains(string(data), "secret") {
		t.Fatal("settings leaked endpoint")
	}
	if _, err := s.Save(true, "generic", "http://example.com/secret"); err == nil || strings.Contains(err.Error(), "secret") {
		t.Fatal("unsafe replacement accepted or reflected")
	}
	if got, err := s.Settings(); err != nil || got != loaded {
		t.Fatal("failed save corrupted destination")
	}
	if _, err := s.Save(false, "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(s.path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("secret not removed: %v", err)
	}
	checkDisabled()
}

func TestProviderPayloads(t *testing.T) {
	for _, tc := range []struct{ provider, url, want string }{
		{"generic", endpoint, `{"kind":"registration","at":"2025-01-01T00:00:00Z"}`},
		{"slack", "https://hooks.slack.com/services/A/B/secret", `{"text":"TeleFlow: SIP registration issue · 2025-01-01T00:00:00Z"}`},
		{"teams", "https://tenant.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/id/triggers/manual/paths/invoke?sig=secret", `{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive","content":{"type":"AdaptiveCard","version":"1.2","body":[{"type":"TextBlock","text":"TeleFlow: SIP registration issue · 2025-01-01T00:00:00Z","wrap":true}]}}]}`},
	} {
		t.Run(tc.provider, func(t *testing.T) {
			var body []byte
			s := serviceForTest(t, func(r *http.Request) (*http.Response, error) {
				if r.Method != "POST" || r.URL.String() != tc.url || r.Header.Get("Content-Type") != "application/json" {
					t.Fatal("invalid webhook request")
				}
				var err error
				body, err = io.ReadAll(r.Body)
				return &http.Response{StatusCode: 202, Body: http.NoBody}, err
			})
			if _, err := s.Save(true, tc.provider, tc.url); err != nil {
				t.Fatal(err)
			}
			if err := s.Send(t.Context(), "registration", "sip:private@company", 1735689600000); err != nil {
				t.Fatal(err)
			}
			var got, want any
			if json.Unmarshal(body, &got) != nil || json.Unmarshal([]byte(tc.want), &want) != nil || !reflect.DeepEqual(got, want) {
				t.Errorf("unexpected payload: %s", body)
			}
			if err := s.Test(t.Context()); err != nil || !strings.Contains(strings.ToLower(string(body)), "test") {
				t.Errorf("test not identified: %s, %v", body, err)
			}
		})
	}
}

func TestInvalidEventsDoNotSend(t *testing.T) {
	s := serviceForTest(t, func(*http.Request) (*http.Response, error) {
		t.Fatal("invalid event sent")
		return nil, nil
	})
	if _, err := s.Save(true, "generic", endpoint); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		kind, id string
		at       int64
	}{{"test", "", 12}, {"arbitrary", "", 1}, {"schedule", "", -1}, {"schedule", "", 1 << 61}, {"failover", strings.Repeat("a", 1024), 1}} {
		if err := s.Send(t.Context(), tc.kind, tc.id, tc.at); err == nil {
			t.Fatalf("invalid %q event accepted", tc.kind)
		}
	}
}

func TestConcurrentSuppressionAndRateLimit(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var sends atomic.Int32
		s := serviceForTest(t, func(*http.Request) (*http.Response, error) {
			sends.Add(1)
			return &http.Response{StatusCode: 200, Body: http.NoBody}, nil
		})
		if _, err := s.Save(true, "generic", endpoint); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		for i := range 20 {
			wg.Go(func() {
				if err := s.Send(t.Context(), "media", "same", int64(i+1)); err != nil {
					t.Error(err)
				}
			})
		}
		wg.Wait()
		if sends.Load() != 1 {
			t.Fatalf("duplicate deliveries: %d", sends.Load())
		}
		for i := range 9 {
			if err := s.Send(t.Context(), "schedule", string(rune('a'+i)), 1); err != nil {
				t.Fatal(err)
			}
		}
		if err := s.Test(t.Context()); err == nil || sends.Load() != 10 {
			t.Fatal("test bypassed rate limit")
		}
		time.Sleep(time.Minute)
		if err := s.Send(t.Context(), "media", "same", 1); err != nil || sends.Load() != 11 {
			t.Fatalf("suppression failed to expire: %v", err)
		}
	})
}

func TestCancellationAndTimeout(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := serviceForTest(t, func(r *http.Request) (*http.Response, error) {
			<-r.Context().Done()
			return nil, r.Context().Err()
		})
		if _, err := s.Save(true, "generic", endpoint); err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		if err := s.Test(t.Context()); !errors.Is(err, context.DeadlineExceeded) || time.Since(start) > 10*time.Second {
			t.Fatalf("missing deadline: %v", err)
		}
		done := make(chan error, 1)
		go func() { done <- s.Test(t.Context()) }()
		synctest.Wait()
		if _, err := s.Save(false, "", ""); err != nil {
			t.Fatal(err)
		}
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Fatalf("disable did not cancel delivery: %v", err)
		}
	})
}
