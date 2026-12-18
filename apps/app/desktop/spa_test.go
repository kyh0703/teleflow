package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func testSPAAssets() fstest.MapFS {
	return fstest.MapFS{
		"frontend/dist/index.html":    {Data: []byte("<!doctype html><title>TeleFlow</title>")},
		"frontend/dist/assets/app.js": {Data: []byte("console.log('app')")},
		"frontend/dist/favicon.png":   {Data: []byte("png")},
	}
}

func TestSPAAssetsServeIndexForClientRoutes(t *testing.T) {
	handler := spaAssets(testSPAAssets())
	for _, target := range []string{"/", "/flow/dashboard", "/flow/builtin-check-direct-call", "/settings/sip", "/call-audio-missing", "/flow/soak?scenarioId=x"} {
		t.Run(target, func(t *testing.T) {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, target, nil)
			handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("GET %s: status = %d, want 200", target, rec.Code)
			}
			if !strings.Contains(rec.Body.String(), "<title>TeleFlow</title>") {
				t.Fatalf("GET %s: body = %q, want index.html", target, rec.Body.String())
			}
			if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
				t.Fatalf("GET %s: content-type = %q", target, ct)
			}
		})
	}
}

func TestSPAAssetsServeStaticFilesAndMissingAssets(t *testing.T) {
	handler := spaAssets(testSPAAssets())

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/assets/app.js", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "console.log('app')" {
		t.Fatalf("static asset: status=%d body=%q", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/favicon.png", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "png" {
		t.Fatalf("favicon: status=%d body=%q", rec.Code, rec.Body.String())
	}

	for _, target := range []string{"/assets/missing.js", "/missing.css", "/wails/missing"} {
		rec = httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s: status = %d, want 404", target, rec.Code)
		}
	}
}

func TestSPAAssetsRejectNonGetForClientRoutes(t *testing.T) {
	handler := spaAssets(testSPAAssets())
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/settings/sip", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("POST client route: status = %d, want 404", rec.Code)
	}

	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodHead, "/settings/sip", nil))
	if rec.Code != http.StatusOK || rec.Body.Len() != 0 {
		t.Fatalf("HEAD client route: status=%d bodyLen=%d", rec.Code, rec.Body.Len())
	}
}
