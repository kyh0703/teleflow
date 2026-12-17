package webrtccheck

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"
)

//go:embed fixture.html
var fixtureHTML string

//go:embed browser.js
var browserJS []byte

//go:embed sip.js
var sipJS []byte

var fixturePage = template.Must(template.New("fixture").Parse(fixtureHTML))

var ErrChromiumUnavailable = errors.New("Chrome or Chromium unavailable; install it or set CHROMIUM_BIN to its absolute executable path")

type ChromiumEvidence struct {
	Browser         string  `json:"browser"`
	Subprotocol     string  `json:"subprotocol"`
	InviteStatus    int     `json:"inviteStatus"`
	ByeStatus       int     `json:"byeStatus"`
	DTLS            string  `json:"dtls"`
	ICE             string  `json:"ice"`
	InboundPackets  int     `json:"inboundPackets"`
	OutboundPackets int     `json:"outboundPackets"`
	ReceivedToneHz  int     `json:"receivedToneHz"`
	ToneRatio       float64 `json:"toneRatio"`
}

type browserResult struct {
	ChromiumEvidence
	ErrorStage string           `json:"errorStage"`
	Gateway    *GatewayEvidence `json:"gateway,omitempty"`
}

type probeResult struct {
	Evidence
	gateway GatewayEvidence
}

func (e browserResult) check() error {
	switch e.ErrorStage {
	case "":
	case "secure context", "SIP WSS upgrade", "synthetic audio setup", "local PCMU offer", "same-host ICE gathering",
		"SIP INVITE/200/ACK and Diago SDP", "ICE and DTLS-SRTP connection", "receiving the Diago 900 Hz tone", "SIP BYE/200":
		return fmt.Errorf("Chromium fixture failed during %s", e.ErrorStage)
	default:
		return errors.New("Chromium fixture reported an unknown failure")
	}
	if !strings.Contains(e.Browser, "Chrome/") || e.Subprotocol != "sip" || e.InviteStatus != 200 || e.ByeStatus != 200 ||
		e.DTLS != "connected" || e.ICE != "succeeded" || e.InboundPackets < 1 || e.OutboundPackets < 1 ||
		e.ReceivedToneHz != diagoToneHz || e.ToneRatio <= 0.65 {
		return errors.New("Chromium did not report complete SIP, DTLS-SRTP and two-way audio evidence")
	}
	return nil
}

type Evidence struct {
	Chromium ChromiumEvidence `json:"chromium"`
	Diago    DiagoEvidence    `json:"diago"`
}

func Run(ctx context.Context, diagnostics io.Writer) (Evidence, error) {
	if err := ctx.Err(); err != nil {
		return Evidence{}, err
	}
	evidence, err := run(ctx, nil)
	if err == nil {
		return evidence.Evidence, nil
	}
	if cause := ctx.Err(); cause != nil {
		return Evidence{}, cause
	}
	if diagnostics != nil && !errors.Is(err, ErrChromiumUnavailable) {
		fmt.Fprintln(diagnostics, "WebRTC fixture:", err)
	}
	return Evidence{}, err
}

func run(parent context.Context, gateway *gatewayConfig) (probeResult, error) {
	var evidence probeResult
	chrome, err := chromiumPath()
	if err != nil {
		return evidence, err
	}
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	config, pin, err := testTLS()
	if err != nil {
		return evidence, errors.New("could not create the temporary loopback TLS certificate")
	}
	identifier := rand.Text()
	var wssAddress, mediaAddresses string
	var peer <-chan peerResult
	resolver := "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"
	if gateway == nil {
		addresses, err := localMediaAddresses()
		if err != nil {
			return evidence, err
		}
		local, results, stopPeer, err := startPeer(ctx, config, identifier, addresses)
		if err != nil {
			return evidence, err
		}
		defer func() {
			cancel()
			stopPeer()
		}()
		wssAddress, peer, mediaAddresses = local, results, strings.Join(addresses, " ")
	} else {
		wssAddress = gateway.wssHost
		if gateway.spki != "" {
			pin += "," + gateway.spki
		}
		host, _, _ := strings.Cut(wssAddress, ":")
		resolver += ", EXCLUDE " + host + ", EXCLUDE " + gateway.turnHost
	}
	url, browser, pageFailure, stopPage, err := servePage(config, wssAddress, identifier, mediaAddresses, gateway)
	if err != nil {
		return evidence, err
	}
	defer stopPage()
	profile, err := os.MkdirTemp("", "teleflow-webrtc-")
	if err != nil {
		return evidence, errors.New("could not create the isolated Chromium profile")
	}
	defer os.RemoveAll(profile)
	cmd, exited, stopChrome, err := launchChromium(ctx, chrome, profile, pin, url, resolver)
	if err != nil {
		return evidence, err
	}
	defer stopChrome()

	for browser != nil || peer != nil {
		select {
		case <-ctx.Done():
			return evidence, ctx.Err()
		case <-exited:
			return evidence, fmt.Errorf("Chromium exited before reporting evidence (exit code %d)", cmd.ProcessState.ExitCode())
		case <-pageFailure:
			return evidence, errors.New("local fixture HTTPS server stopped before reporting evidence")
		case report := <-browser:
			if gateway != nil {
				if err := report.checkGateway(); err != nil {
					return evidence, err
				}
				evidence.gateway = *report.Gateway
				return evidence, nil
			}
			if err := report.check(); err != nil {
				return evidence, err
			}
			evidence.Chromium = report.ChromiumEvidence
			browser = nil
		case report := <-peer:
			if report.err != nil {
				return evidence, report.err
			}
			evidence.Diago = report.evidence
			peer = nil
		}
	}
	return evidence, nil
}

func servePage(config *tls.Config, wssAddress, identifier, mediaAddresses string, gateway *gatewayConfig) (string, <-chan browserResult, <-chan struct{}, func() error, error) {
	listener, err := net.Listen("tcp4", loopback+":0")
	if err != nil {
		return "", nil, nil, nil, errors.New("could not listen for local fixture HTTPS")
	}
	origin := "https://" + listener.Addr().String()
	path := "/" + identifier + "/"
	result := make(chan browserResult, 1)
	data := struct {
		WSSAddress     string
		MediaAddresses string
		Gateway        bool
	}{wssAddress, mediaAddresses, gateway != nil}
	mux := http.NewServeMux()
	if gateway != nil {
		gateway.mount(mux, path, origin)
	}
	mux.HandleFunc("GET "+path+"{$}", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self' wss://"+wssAddress+"; frame-ancestors 'none'")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=()")
		_ = fixturePage.Execute(w, data)
	})
	serveScript := func(script []byte) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			_, _ = w.Write(script)
		}
	}
	mux.HandleFunc("GET "+path+"browser.js", serveScript(browserJS))
	mux.HandleFunc("GET "+path+"sip.js", serveScript(sipJS))
	mux.HandleFunc("POST "+path+"result", func(w http.ResponseWriter, r *http.Request) {
		if !allowProbeRequest(r, origin) {
			http.Error(w, "expected same-origin fixture result", http.StatusBadRequest)
			return
		}
		var report browserResult
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&report); err != nil {
			http.Error(w, "invalid fixture result", http.StatusBadRequest)
			return
		}
		select {
		case result <- report:
			w.WriteHeader(http.StatusNoContent)
		default:
			http.Error(w, "fixture result already received", http.StatusConflict)
		}
	})
	server := &http.Server{
		Handler:           mux,
		TLSConfig:         config.Clone(),
		ErrorLog:          log.New(io.Discard, "", 0),
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      5 * time.Second,
	}
	failure := make(chan struct{})
	go func() {
		if err := server.ServeTLS(listener, "", ""); err != nil && !errors.Is(err, http.ErrServerClosed) {
			close(failure)
		}
	}()
	return origin + path, result, failure, server.Close, nil
}

func testTLS() (*tls.Config, string, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, "", err
	}
	now := time.Now()
	cert := &x509.Certificate{
		SerialNumber: big.NewInt(1), NotBefore: now.Add(-time.Minute), NotAfter: now.Add(time.Hour),
		IPAddresses: []net.IP{net.IPv4(127, 0, 0, 1)}, KeyUsage: x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, cert, cert, &key.PublicKey, key)
	if err != nil {
		return nil, "", err
	}
	spki, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	if err != nil {
		return nil, "", err
	}
	pin := sha256.Sum256(spki)
	return &tls.Config{
		MinVersion:   tls.VersionTLS12,
		Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}},
	}, base64.StdEncoding.EncodeToString(pin[:]), nil
}

func chromiumPath() (string, error) {
	if override := os.Getenv("CHROMIUM_BIN"); override != "" {
		if filepath.IsAbs(override) {
			if path, err := exec.LookPath(override); err == nil {
				return path, nil
			}
		}
		return "", fmt.Errorf("invalid CHROMIUM_BIN: %w", ErrChromiumUnavailable)
	}
	for _, candidate := range []string{
		"chromium", "chromium-browser", "google-chrome", "google-chrome-stable",
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	} {
		if path, err := exec.LookPath(candidate); err == nil && filepath.IsAbs(path) {
			return path, nil
		}
	}
	return "", ErrChromiumUnavailable
}

func launchChromium(ctx context.Context, path, profile, pin, url, resolver string) (*exec.Cmd, <-chan struct{}, func(), error) {
	browserCtx, cancel := context.WithCancel(ctx)
	cmd := exec.CommandContext(browserCtx, path,
		"--headless", "--user-data-dir="+profile, "--ignore-certificate-errors-spki-list="+pin,
		"--allow-loopback-in-peer-connection", "--disable-features=WebRtcHideLocalIpsWithMdns",
		"--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling",
		"--disable-background-networking", "--disable-component-update", "--disable-sync",
		"--disable-extensions", "--no-first-run", "--no-default-browser-check", "--no-proxy-server",
		"--host-resolver-rules="+resolver, url,
	)
	cmd.Env = slices.DeleteFunc(os.Environ(), func(entry string) bool {
		return strings.HasPrefix(entry, "TELEFLOW_")
	})
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		cancel()
		return nil, nil, nil, errors.New("could not launch the isolated Chromium executable")
	}
	exited := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(exited)
	}()
	return cmd, exited, func() { cancel(); <-exited }, nil
}
