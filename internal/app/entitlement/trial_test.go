package entitlement

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"teleflow/internal/core/license"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/version"
)

const trialTestToken = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
const trialTestCode = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE"

func trialBuild(t *testing.T, origin string) (string, ed25519.PrivateKey) {
	t.Helper()
	key, date := version.LicensePublicKey, version.ReleaseDate
	mode, server := version.LicenseMode, version.LicenseServerURL
	t.Cleanup(func() {
		version.LicensePublicKey, version.ReleaseDate = key, date
		version.LicenseMode, version.LicenseServerURL = mode, server
	})
	private := ed25519.NewKeyFromSeed(make([]byte, ed25519.SeedSize))
	version.LicensePublicKey = base64.RawURLEncoding.EncodeToString(private.Public().(ed25519.PublicKey))
	version.ReleaseDate = "2026-12-12"
	version.LicenseMode, version.LicenseServerURL = "", origin
	dir := t.TempDir()
	for _, name := range []string{"HOME", "XDG_CONFIG_HOME", "AppData"} {
		t.Setenv(name, dir)
	}
	t.Setenv("TELEFLOW_LICENSE_FILE", "")
	t.Setenv("TELEFLOW_TRIAL_TOKEN", "")
	config, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	return filepath.Join(config, "teleflow"), private
}

func TestTrialRunRequiresCurrentServerApproval(t *testing.T) {
	var expired atomic.Bool
	until := time.Now().UTC().Add(7 * 24 * time.Hour).Format(time.RFC3339)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if r.Method != http.MethodPost || r.RequestURI != "/api/v1/trials/verify" || err != nil || len(body) != 0 || r.Header.Get("Authorization") != "Bearer "+trialTestToken {
			t.Error("verification must send only a bearer token to the pinned endpoint")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if expired.Load() {
			w.WriteHeader(http.StatusGone)
			fmt.Fprintf(w, `{"status":"expired","expiresAt":%q}`, until)
			return
		}
		fmt.Fprintf(w, `{"status":"trial","expiresAt":%q}`, until)
	}))
	defer server.Close()
	trialBuild(t, server.URL)
	t.Setenv("TELEFLOW_TRIAL_TOKEN", trialTestToken)
	t.Setenv("TELEFLOW_LICENSE_SERVER_URL", "http://127.0.0.1:1")
	if err := CheckRun(t.Context()); err != nil {
		t.Fatalf("verified trial did not authorize a PBX run: %v", err)
	}
	ctx, err := AuthorizeProRun(t.Context())
	if err != nil {
		t.Fatalf("verified trial did not authorize a CLI run: %v", err)
	}
	expired.Store(true)
	if !errors.Is(CheckRun(ctx), ErrProLicenseRequired) {
		t.Error("a previous approval bypassed server expiry on the next run")
	}
	if _, err := AuthorizeProRun(t.Context()); !errors.Is(err, ErrProLicenseRequired) {
		t.Errorf("expired CLI run error = %v", err)
	}
	if err := CheckRun(ports.WithLocalOnly(t.Context())); err != nil {
		t.Errorf("local run denied after expiry: %v", err)
	}
}

func TestServerURLAloneDoesNotEnableDevelopmentBypass(t *testing.T) {
	trialBuild(t, "https://licenses.example.org")
	version.LicensePublicKey, version.ReleaseDate = "", ""
	if !errors.Is(CheckRun(t.Context()), ErrProLicenseRequired) {
		t.Fatal("partially configured build granted Pro")
	}
}

func TestTrialActivationPersistsOnlySuccessfulExchanges(t *testing.T) {
	until := time.Now().UTC().Add(7 * 24 * time.Hour).Format(time.RFC3339)
	var used atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.RequestURI {
		case "/api/v1/trials/activate":
			var payload map[string]string
			if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Authorization") != "" ||
				json.NewDecoder(r.Body).Decode(&payload) != nil || len(payload) != 1 || payload["code"] != trialTestCode {
				t.Error("activation must send only the code in JSON")
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if used.Swap(true) {
				w.WriteHeader(http.StatusUnauthorized)
				io.WriteString(w, `{"status":"invalid"}`)
				return
			}
			fmt.Fprintf(w, `{"status":"trial","token":%q,"expiresAt":%q}`, trialTestToken, until)
		case "/api/v1/trials/verify":
			if r.Header.Get("Authorization") != "Bearer "+trialTestToken {
				t.Error("verification did not use the saved token")
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			fmt.Fprintf(w, `{"status":"trial","expiresAt":%q}`, until)
		default:
			t.Error("unrecognized trial endpoint")
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	dir, _ := trialBuild(t, server.URL+"/")
	if got := LicenseStatus(t.Context()); got != (Status{State: "free", PortalURL: server.URL}) {
		t.Fatalf("before activation: %+v", got)
	}
	if got, err := ActivateTrial(t.Context(), "not a code"); err != nil || got.State != "invalid" {
		t.Fatalf("malformed code = %+v, %v", got, err)
	}
	want := Status{State: "trial", ExpiresAt: until, PortalURL: server.URL}
	if got, err := ActivateTrial(t.Context(), trialTestCode); err != nil || got != want {
		t.Fatalf("activation = %+v, %v", got, err)
	}
	if got, err := ActivateTrial(t.Context(), trialTestCode); err != nil || got.State != "invalid" {
		t.Fatalf("replay = %+v, %v", got, err)
	}
	assertPrivateCredential(t, filepath.Join(dir, "trial.token"), []byte(trialTestToken))
	if got := LicenseStatus(t.Context()); got != want {
		t.Fatalf("saved trial = %+v", got)
	}
	t.Setenv("TELEFLOW_TRIAL_TOKEN", "bad-token")
	if got := LicenseStatus(t.Context()); got.State != "invalid" {
		t.Fatalf("invalid CI token fell back to saved trial: %+v", got)
	}
	t.Setenv("TELEFLOW_TRIAL_TOKEN", "")
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if got := LicenseStatus(ctx); got.State != "unavailable" {
		t.Fatalf("canceled verification = %+v", got)
	}
	server.Close()
	if !errors.Is(CheckRun(t.Context()), ErrProLicenseRequired) {
		t.Error("cached approval survived loss of the server")
	}
}

func TestTrialDeniesUntrustedResponsesAndRedirects(t *testing.T) {
	now := time.Now().UTC()
	active := fmt.Sprintf(`{"status":"trial","token":%q,"expiresAt":%q}`, trialTestToken, now.Add(time.Hour).Format(time.RFC3339))
	stale := now.Add(-time.Hour).Format(time.RFC3339)
	for _, tc := range []struct {
		name string
		code int
		body string
		want string
	}{
		{"redirect", 307, active, "unavailable"},
		{"oversized", 200, active + strings.Repeat(" ", 65536), "unavailable"},
		{"trailing data", 200, active + `{}`, "unavailable"},
		{"malformed token", 200, strings.Replace(active, trialTestToken, "malformed", 1), "unavailable"},
		{"missing expiry", 200, `{"status":"trial"}`, "unavailable"},
		{"already expired", 200, fmt.Sprintf(`{"status":"trial","token":%q,"expiresAt":%q}`, trialTestToken, stale), "expired"},
		{"expired account", 410, fmt.Sprintf(`{"status":"expired","expiresAt":%q}`, stale), "expired"},
		{"server error", 503, active, "unavailable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/other" {
					t.Error("followed a credential redirect")
					return
				}
				w.Header().Set("Content-Type", "application/json")
				if tc.code == 307 {
					w.Header().Set("Location", "/other")
				}
				w.WriteHeader(tc.code)
				io.WriteString(w, tc.body)
			}))
			defer server.Close()
			dir, _ := trialBuild(t, server.URL)
			got, err := ActivateTrial(t.Context(), trialTestCode)
			if err != nil || got.State != tc.want || got.PortalURL != server.URL || tc.want == "expired" && got.ExpiresAt != stale {
				t.Fatalf("activation = %+v, %v", got, err)
			}
			if _, err := os.Stat(filepath.Join(dir, "trial.token")); !errors.Is(err, os.ErrNotExist) {
				t.Errorf("failed exchange left a token: %v", err)
			}
			t.Setenv("TELEFLOW_TRIAL_TOKEN", trialTestToken)
			if !errors.Is(CheckRun(t.Context()), ErrProLicenseRequired) {
				t.Error("invalid response authorized a run")
			}
		})
	}
}

func TestTrialVerificationRejectsReplayedActivation(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"status":"trial","token":%q,"expiresAt":%q}`, trialTestToken, time.Now().UTC().Add(time.Hour).Format(time.RFC3339))
	}))
	defer server.Close()
	trialBuild(t, server.URL)
	t.Setenv("TELEFLOW_TRIAL_TOKEN", trialTestToken)
	if !errors.Is(CheckRun(t.Context()), ErrProLicenseRequired) {
		t.Error("activation response substituted for verification")
	}
}

func TestTrialRequiresTrustedOriginAndProductionMetadata(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("trial disabled build sent credentials")
	}))
	defer server.Close()
	trialBuild(t, server.URL)
	t.Setenv("TELEFLOW_LICENSE_SERVER_URL", server.URL)
	for _, url := range []string{"", "http://localhost", "http://example.org", "https://", "https://user@host", "https://host:70000", "https://host/path", "https://host?query", "https://host#fragment"} {
		version.LicenseServerURL = url
		if got := LicenseStatus(t.Context()); got.PortalURL != "" {
			t.Errorf("allowed untrusted origin: %+v", got)
		}
	}
	version.LicenseServerURL = "https://licenses.example.org"
	if got := LicenseStatus(t.Context()); got.PortalURL != version.LicenseServerURL {
		t.Errorf("HTTPS origin unavailable: %+v", got)
	}
	version.LicenseServerURL = server.URL
	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Setenv("TELEFLOW_TRIAL_TOKEN", trialTestToken)
	for _, tc := range []struct{ key, date, mode string }{
		{key, date, "sandbox"},
		{key, date, "unknown"},
		{"invalid", date, ""},
		{key, "2026-02-29", ""},
		{"", date, ""},
		{key, "", ""},
	} {
		version.LicensePublicKey, version.ReleaseDate, version.LicenseMode = tc.key, tc.date, tc.mode
		if got := LicenseStatus(t.Context()); got.PortalURL != "" || got.State == "trial" {
			t.Errorf("enabled trial for invalid build: %+v", got)
		}
		if got, err := ActivateTrial(t.Context(), trialTestCode); err != nil || got.State != "unavailable" {
			t.Errorf("activation on unsupported build = %+v, %v", got, err)
		}
	}
	version.LicensePublicKey, version.ReleaseDate, version.LicenseServerURL = "", "", ""
	if got := LicenseStatus(t.Context()); got != (Status{State: "development"}) {
		t.Errorf("development status = %+v", got)
	}
}

func TestInstallLicensePreservesOfflinePaidPrecedenceAndSandboxIsolation(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("paid or sandbox build attempted trial access")
	}))
	defer server.Close()
	dir, key := trialBuild(t, server.URL)
	t.Setenv("TELEFLOW_TRIAL_TOKEN", trialTestToken)
	raw, err := license.Issue(key, "Example Seat", "2026-12-12", "2026-12-12")
	if err != nil {
		t.Fatal(err)
	}
	sandbox, err := license.IssueSandbox(key, "Example Test", "2026-12-12", "2026-12-12")
	if err != nil {
		t.Fatal(err)
	}
	if err := InstallLicense(raw); err != nil {
		t.Fatal(err)
	}
	if err := InstallLicense(sandbox); err == nil {
		t.Error("production accepted a sandbox license")
	}
	if err := InstallLicense([]byte("tampered")); err == nil {
		t.Error("installed a tampered license")
	}
	t.Setenv("TELEFLOW_LICENSE_FILE", filepath.Join(dir, "override.tfl"))
	if err := InstallLicense(raw); err == nil {
		t.Error("ignored a paid license path override")
	}
	t.Setenv("TELEFLOW_LICENSE_FILE", "")
	assertPrivateCredential(t, filepath.Join(dir, "license.tfl"), raw)
	if got := LicenseStatus(t.Context()); got.State != "pro" || got.ExpiresAt != "" {
		t.Errorf("paid status = %+v", got)
	}
	if got, err := ActivateTrial(t.Context(), trialTestCode); err != nil || got.State != "pro" {
		t.Errorf("activation displaced paid state: %+v, %v", got, err)
	}
	if err := CheckRun(t.Context()); err != nil {
		t.Errorf("paid offline run failed: %v", err)
	}
	version.LicenseMode = "sandbox"
	if err := InstallLicense(raw); err == nil || !errors.Is(CheckRun(t.Context()), ErrProLicenseRequired) {
		t.Error("sandbox accepted production credentials")
	}
	if err := InstallLicense(sandbox); err != nil {
		t.Fatal(err)
	}
	if got := LicenseStatus(t.Context()); got != (Status{State: "pro"}) {
		t.Errorf("sandbox status = %+v", got)
	}
}

func TestActivationDoesNotReportSuccessWhenTokenCannotBeStored(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, `{"status":"trial","token":%q,"expiresAt":%q}`, trialTestToken, time.Now().UTC().Add(time.Hour).Format(time.RFC3339))
	}))
	defer server.Close()
	dir, _ := trialBuild(t, server.URL)
	if err := os.MkdirAll(filepath.Join(dir, "trial.token"), 0o700); err != nil {
		t.Fatal(err)
	}
	got, err := ActivateTrial(t.Context(), trialTestCode)
	if err == nil || got.State == "trial" || strings.Contains(err.Error(), trialTestToken) {
		t.Errorf("storage failure incorrectly reported: %+v, %v", got, err)
	}
}

func assertPrivateCredential(t *testing.T, path string, want []byte) {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(raw, want) {
		t.Fatalf("stored credential did not match: %v", err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Errorf("credential permissions = %o", info.Mode().Perm())
	}
}
