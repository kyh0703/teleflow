package licenseportal

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path/filepath"

	"teleflow/internal/core/license"
)

var Assets = [...]string{"index.html", "styles.css", "portal.js", "alice.png", "bob.png"}

type Config struct {
	WebDir      string
	PublicKey   string
	ReleaseDate string
	DownloadURL string
}

func ValidateAssets(webDir string) error {
	for _, file := range Assets {
		if info, err := statRegular(filepath.Join(webDir, file)); err != nil || !info {
			return errors.New("missing portal asset " + file)
		}
	}
	return nil
}

func New(trials http.Handler, cfg Config) http.Handler {
	mux := http.NewServeMux()
	for _, file := range Assets {
		route := "/" + file
		if file == "index.html" {
			route = "/{$}"
		}
		path := filepath.Join(cfg.WebDir, file)
		mux.HandleFunc("GET "+route, func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, path) })
	}
	mux.Handle("/api/v1/trials", trials)
	mux.Handle("/api/v1/trials/", trials)
	mux.HandleFunc("GET /api/v1/release", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"downloadUrl": cfg.DownloadURL, "releaseDate": cfg.ReleaseDate})
	})
	mux.HandleFunc("POST /api/v1/licenses/verify", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		reply := func(code int, status string) {
			w.WriteHeader(code)
			json.NewEncoder(w).Encode(map[string]string{"status": status, "releaseDate": cfg.ReleaseDate})
		}
		if cfg.PublicKey == "" || cfg.ReleaseDate == "" {
			reply(503, "unavailable")
			return
		}
		if r.Header.Get("Content-Type") != "application/octet-stream" {
			reply(415, "invalid")
			return
		}
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, license.MaxFileSize))
		if _, large := errors.AsType[*http.MaxBytesError](err); large {
			reply(413, "invalid")
			return
		}
		if err != nil || license.Verify(raw, cfg.PublicKey, cfg.ReleaseDate) != nil {
			reply(422, "invalid")
			return
		}
		reply(200, "pro")
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		mux.ServeHTTP(w, r)
	})
}
