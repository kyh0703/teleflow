package monitoralerts

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
)

func TestUnsafeDestinationRejectedBeforeSave(t *testing.T) {
	s := serviceForTest(t, nil)
	for _, raw := range []string{
		"http://example.com", "https://example.com/secret#fragment", "https://user:secret@example.com", "https://example.com:22",
		"https://localhost", "https://x.localhost.", "https://printer.local", "https://internal", "https://metadata.google.internal",
		"https://127.0.0.1", "https://[::ffff:169.254.169.254]", "https://[fe80::1%25en0]", "https://10.0.0.1", "https://[::1]",
		"https://[::ffff:8.8.8.8%25en0]",
		"https://example.com/" + strings.Repeat("a", 8192),
	} {
		if _, err := s.Save(true, "generic", raw); err == nil {
			t.Errorf("accepted %.50s", raw)
		}
	}
	for _, provider := range []string{"slack", "teams", "unknown"} {
		if _, err := s.Save(true, provider, "https://hooks.slack.com.example.org/services/secret"); err == nil {
			t.Errorf("accepted spoofed %s host", provider)
		}
	}
}

func TestMixedDNSAnswersNeverDial(t *testing.T) {
	for _, address := range []string{"127.0.0.1", "10.0.0.1", "100.64.0.1", "169.254.169.254", "168.63.129.16", "198.18.0.2", "224.0.0.1", "240.0.0.1", "::1", "::ffff:192.168.1.2", "64:ff9b::a00:1", "2002:7f00:1::1", "fd00::1", "fe80::1"} {
		t.Run(address, func(t *testing.T) {
			var dials atomic.Int32
			tr := newTransport(func(context.Context, string, string) ([]netip.Addr, error) {
				return []netip.Addr{netip.MustParseAddr("8.8.8.8"), netip.MustParseAddr(address)}, nil
			}, func(context.Context, string, string) (net.Conn, error) {
				dials.Add(1)
				return nil, io.EOF
			})
			s := serviceForTest(t, tr.RoundTrip)
			if _, err := s.Save(true, "generic", endpoint); err != nil {
				t.Fatal(err)
			}
			if err := s.Test(t.Context()); err == nil || dials.Load() != 0 || strings.Contains(err.Error(), "secret") {
				t.Fatalf("unsafe resolution: %v", err)
			}
		})
	}
}

func TestPinnedTLSWithoutRedirectsOrSecretErrors(t *testing.T) {
	var received atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received.Add(1)
		if r.Host != "example.com" || r.TLS.ServerName != "example.com" {
			t.Error("hostname not preserved")
		}
		switch r.URL.Path {
		case "/post":
			w.WriteHeader(204)
		case "/redirect":
			http.Redirect(w, r, "/post", 307)
		default:
			http.Error(w, "secret", 400)
		}
	}))
	defer server.Close()
	var resolutions atomic.Int32
	tr := newTransport(func(context.Context, string, string) ([]netip.Addr, error) {
		if resolutions.Add(1) == 2 {
			return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
		}
		return []netip.Addr{netip.MustParseAddr("8.8.8.8")}, nil
	}, func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != "8.8.8.8:443" {
			t.Errorf("unvalidated dial: %s", addr)
			return nil, io.EOF
		}
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	})
	tr.TLSClientConfig.RootCAs = server.Client().Transport.(*http.Transport).TLSClientConfig.RootCAs
	s := serviceForTest(t, tr.RoundTrip)
	if _, err := s.Save(true, "generic", endpoint); err != nil {
		t.Fatal(err)
	}
	if err := s.Test(t.Context()); err != nil {
		t.Fatal(err)
	}
	for _, raw := range []string{endpoint, "https://example.com/redirect?sig=secret", "https://example.com/failure?sig=secret", "https://mismatch.example.org/post?sig=secret"} {
		if _, err := s.Save(true, "generic", raw); err != nil {
			t.Fatal(err)
		}
		if err := s.Test(t.Context()); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatalf("missing or unsafe delivery failure: %v", err)
		}
	}
	if received.Load() != 3 {
		t.Fatalf("unsafe requests reached server: %d", received.Load())
	}
}
