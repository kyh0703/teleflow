package licenseportal

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"teleflow/internal/core/license"
)

func portalHandler(trials http.Handler, web, key, date, download string) http.Handler {
	return New(trials, Config{WebDir: web, PublicKey: key, ReleaseDate: date, DownloadURL: download})
}

func TestPortalLicenseBoundaries(t *testing.T) {
	pub, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	const day = "2026-04-01"
	paid, err := license.Issue(key, "Private Customer", day, day)
	if err != nil {
		t.Fatal(err)
	}
	sandbox, err := license.IssueSandbox(key, "Test Customer", day, day)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name, release string
		body          []byte
		code          int
		state         string
	}{
		{"covered", day, paid, 200, "pro"},
		{"unsupported release", "2027-04-01", paid, 422, "invalid"},
		{"test key envelope", day, sandbox, 422, "invalid"},
		{"modified", day, append([]byte("X"), paid...), 422, "invalid"},
		{"too large", day, bytes.Repeat([]byte{'x'}, license.MaxFileSize+1), 413, "invalid"},
		{"unconfigured", "", paid, 503, "unavailable"},
	} {
		t.Run(test.name, func(t *testing.T) {
			h := portalHandler(http.NotFoundHandler(), "../../../../apps/web/portal", base64.RawURLEncoding.EncodeToString(pub), test.release, "")
			r := httptest.NewRequest("POST", "/api/v1/licenses/verify", bytes.NewReader(test.body))
			r.Header.Set("Content-Type", "application/octet-stream")
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			var result struct{ Status, ReleaseDate string }
			if json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Status != test.state || w.Code != test.code || (w.Code == 200 && result.ReleaseDate != day) {
				t.Fatalf("status %d, result %+v", w.Code, result)
			}
			if w.Header().Get("Cache-Control") != "no-store" || strings.Contains(w.Body.String(), "Customer") || bytes.Contains(w.Body.Bytes(), test.body) {
				t.Fatal("private data must not be returned or cached")
			}
		})
	}
}

func TestPortalServesExampleEndpoints(t *testing.T) {
	h := portalHandler(http.NotFoundHandler(), "../../../../apps/web/portal", "", "", "")
	for _, path := range []string{"/alice.png", "/bob.png"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != http.StatusOK || http.DetectContentType(w.Body.Bytes()) != "image/png" {
			t.Errorf("missing endpoint illustration: %s", path)
		}
	}
}

func TestPortalExposesOnlyPublicAssets(t *testing.T) {
	h := portalHandler(http.NotFoundHandler(), "../../../../apps/web/portal", "", "", "")
	for _, path := range []string{"/license.tfl", "/main.go", "/stage-evaluation.sh", "/trials.db"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 404 {
			t.Fatalf("%s: got %d", path, w.Code)
		}
	}
}
