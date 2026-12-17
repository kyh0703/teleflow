package diago

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"teleflow/internal/app/scenario/templates"
)

func TestSIPWebSocketBrowser(t *testing.T) {
	if os.Getenv("TELEFLOW_TEST_WS_BROWSER") != "1" {
		t.Skip("set TELEFLOW_TEST_WS_BROWSER=1 to test local Chromium SIP calls")
	}
	chrome := wsBrowserExecutable(t)
	phone, err := os.ReadFile("ws_browser_test.js")
	if err != nil {
		t.Fatal(err)
	}
	for _, transport := range []string{"WS", "WSS"} {
		for _, kind := range []string{templates.WSIncoming, templates.WSOutgoing} {
			t.Run(transport+"/"+kind, func(t *testing.T) {
				engine, repo, events := newTestEngine(t, 19000)
				ln, err := net.Listen("tcp4", "127.0.0.1:0")
				if err != nil {
					t.Fatal(err)
				}
				port := ln.Addr().(*net.TCPAddr).Port
				if err = ln.Close(); err != nil {
					t.Fatal(err)
				}
				req := templates.Request{
					Kind: kind, Name: kind, Extension: "100", WSPeerDN: "200", LocalPort: port,
					Transport: transport, WSPath: "/sip", WSWebRTC: true,
				}
				var pin string
				if transport == "WSS" {
					req.TLSCertFile, req.TLSKeyFile = newSIPTLSFixture(t)
					pin = wsBrowserPin(t, req.TLSCertFile)
				}
				starter, err := templates.Build(req, 0)
				if err != nil {
					t.Fatal(err)
				}
				scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", starter.Name, starter.FlowData)
				if err != nil {
					t.Fatal(err)
				}
				if err := engine.StartScenario(scenario.ID); err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() {
					if engine.IsRunning() {
						_ = engine.StopScenario()
					}
				})
				incoming := kind == templates.WSIncoming
				runWSBrowserPhone(t, chrome, phone, port, incoming, transport, pin)
				if !waitForEvent(t, events, EventCompleted, 3*time.Second) {
					t.Fatalf("scenario did not complete after browser answered BYE (failures: %d)", len(events.GetEventsByName(EventFailed)))
				}
				wantACK := "sent"
				if incoming {
					wantACK = "received"
				}
				checkWSBrowserTrace(t, events, wantACK)
			})
		}
	}
}

func wsBrowserPin(t *testing.T, certFile string) string {
	t.Helper()
	data, err := os.ReadFile(certFile)
	if err != nil {
		t.Fatal(err)
	}
	block, _ := pem.Decode(data)
	if block == nil {
		t.Fatal("certificate PEM not decoded")
	}
	cert, err := x509.ParseCertificate(block.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	key, err := x509.MarshalPKIXPublicKey(cert.PublicKey)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(key)
	return base64.StdEncoding.EncodeToString(sum[:])
}

func wsBrowserExecutable(t *testing.T) string {
	t.Helper()
	if path := os.Getenv("CHROMIUM_BIN"); path != "" {
		if !filepath.IsAbs(path) {
			t.Fatal("CHROMIUM_BIN must be an absolute path")
		}
		return path
	}
	for _, name := range []string{
		"chromium", "chromium-browser", "google-chrome", "google-chrome-stable",
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	} {
		if path, err := exec.LookPath(name); err == nil && filepath.IsAbs(path) {
			return path
		}
	}
	t.Fatal("install Chrome or Chromium or set CHROMIUM_BIN to its absolute path")
	return ""
}

type wsBrowserReport struct {
	Stage, Failure, ICE, DTLS, Codec string
}

func runWSBrowserPhone(t *testing.T, chrome string, phone []byte, port int, incoming bool, transport, pin string) {
	t.Helper()
	interfaces, err := net.InterfaceAddrs()
	if err != nil {
		t.Fatal(err)
	}
	addresses := []string{"127.0.0.1"}
	for _, addr := range interfaces {
		if network, ok := addr.(*net.IPNet); ok && network.IP.To4() != nil && network.IP.IsPrivate() {
			addresses = append(addresses, network.IP.String())
		}
	}
	result := make(chan wsBrowserReport, 1)
	path := "/" + rand.Text() + "/"
	mux := http.NewServeMux()
	scheme := "ws"
	if transport == "WSS" {
		scheme = "wss"
	}
	mux.HandleFunc("GET "+path+"{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", fmt.Sprintf("default-src 'none'; script-src 'self'; connect-src 'self' %s://127.0.0.1:%d; frame-ancestors 'none'", scheme, port))
		w.Header().Set("Permissions-Policy", "camera=(), microphone=()")
		fmt.Fprintf(w, `<body data-host="127.0.0.1:%d" data-incoming="%t" data-addresses="%s" data-transport="%s"><script type="module" src="phone.js"></script>`, port, incoming, strings.Join(addresses, " "), transport)
	})
	mux.HandleFunc("GET "+path+"phone.js", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/javascript")
		_, _ = w.Write(phone)
	})
	mux.HandleFunc("POST "+path+"result", func(w http.ResponseWriter, r *http.Request) {
		var report wsBrowserReport
		if r.Header.Get("Origin") != "http://"+r.Host || json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&report) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		select {
		case result <- report:
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusConflict)
		}
	})
	page := httptest.NewServer(mux)
	t.Cleanup(page.Close)
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	args := []string{
		"--headless", "--user-data-dir=" + t.TempDir(), "--allow-loopback-in-peer-connection",
		"--disable-features=WebRtcHideLocalIpsWithMdns", "--disable-background-timer-throttling",
		"--disable-background-networking", "--disable-component-update", "--disable-sync",
		"--disable-extensions", "--no-first-run", "--no-default-browser-check", "--no-proxy-server",
		"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
	}
	if pin != "" {
		args = append(args, "--ignore-certificate-errors-spki-list="+pin)
	}
	args = append(args, page.URL+path)
	cmd := exec.CommandContext(ctx, chrome, args...)
	cmd.Env = slices.DeleteFunc(os.Environ(), func(entry string) bool { return strings.HasPrefix(entry, "TELEFLOW_") })
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		cancel()
		t.Fatal("could not launch an isolated Chromium profile; check CHROMIUM_BIN")
	}
	exited := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(exited)
	}()
	t.Cleanup(func() { cancel(); <-exited })
	select {
	case <-exited:
		t.Fatalf("Chromium exited before reporting a SIP result (code %d)", cmd.ProcessState.ExitCode())
	case <-ctx.Done():
		t.Fatalf("waiting for Chromium SIP result: %v", ctx.Err())
	case report := <-result:
		if report.Stage != "complete" || report.Failure != "" || report.ICE != "succeeded" || report.DTLS != "connected" || !strings.EqualFold(report.Codec, "audio/PCMU") {
			t.Fatalf("Chromium SIP call failed: %+v", report)
		}
	}
}

func checkWSBrowserTrace(t *testing.T, events *TestEventEmitter, wantACK string) {
	t.Helper()
	secret := regexp.MustCompile(`(?i)(?:ice-pwd|inline):[a-z0-9+/]{16,}|authorization:\s*(?:basic|bearer|digest)\s`)
	var offer, answer, byeOK bool
	var callID string
	acks := 0
	for _, event := range events.GetEvents() {
		msg, _ := event.Data["sipMessage"].(map[string]any)
		raw, _ := msg["raw"].(string)
		message, _ := event.Data["message"].(string)
		failure, _ := event.Data["error"].(string)
		if secret.MatchString(raw) || secret.MatchString(message) || secret.MatchString(failure) {
			t.Fatal("engine event exposed a SIP credential, ICE password or SDES key")
		}
		if event.Data["source"] != "sip" {
			continue
		}
		switch msg["method"] {
		case "INVITE":
			if strings.Contains(raw, "UDP/TLS/RTP/SAVP") {
				offer = offer || msg["messageType"] == "request"
				answer = answer || msg["responseCode"] == 200
			}
		case "ACK":
			acks++
			callID = msg["callId"].(string)
			if msg["direction"] != wantACK {
				t.Errorf("ACK was %v, want %s", msg["direction"], wantACK)
			}
		case "BYE":
			byeOK = byeOK || msg["direction"] == "received" && msg["responseCode"] == 200
		}
	}
	if !offer || !answer || acks != 1 || !byeOK {
		t.Fatalf("missing WebRTC exchange or duplicate ACK: offer=%t answer=%t ACKs=%d BYE/200=%t", offer, answer, acks, byeOK)
	}
	audio := negotiatedAudioLogs(t, events)
	if len(audio) != 1 {
		t.Fatalf("want one negotiated WebRTC codec, got %v", audio)
	}
	checkNegotiatedAudio(t, audio[0], callID, "PCMU", 0, 0)
}
