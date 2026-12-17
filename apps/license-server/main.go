package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"
	"teleflow/internal/app/license"
	"teleflow/internal/version"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

var portalAssets = [...]string{"index.html", "styles.css", "portal.js", "alice.png", "bob.png"}

func run() error {
	addr := flag.String("listen", "127.0.0.1:8787", "HTTP listen address behind the HTTPS proxy")
	data := flag.String("data", "", "private directory for persistent trial records")
	web := flag.String("web", "apps/web/portal", "public portal directory")
	download := flag.String("download", "", "HTTPS link to the matching Pro archive")
	flag.Parse()
	if *data == "" {
		return errors.New("-data is required")
	}
	if *download != "" {
		u, err := url.Parse(*download)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
			return errors.New("invalid HTTPS download URL")
		}
	}
	if version.LicenseMode != "" {
		return errors.New("do not deploy the license server with sandbox metadata")
	}
	if version.LicensePublicKey != "" || version.ReleaseDate != "" {
		if err := license.ValidateBuildMetadata(version.LicensePublicKey, version.ReleaseDate); err != nil {
			return err
		}
	}
	for _, path := range portalAssets {
		if info, err := os.Stat(filepath.Join(*web, path)); err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("missing portal asset %s", path)
		}
	}
	mailer, err := mailConfigFromEnv()
	if err != nil {
		return err
	}
	if err := os.MkdirAll(*data, 0700); err != nil {
		return err
	}
	path, err := filepath.Abs(filepath.Join(*data, "trials.db"))
	if err != nil {
		return err
	}
	db, err := sql.Open(sqliteshim.ShimName, (&url.URL{Scheme: "file", Path: filepath.ToSlash(path)}).String())
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	trials, err := newTrialHandler(db, mailer.send, time.Now)
	if err != nil {
		return err
	}
	srv := http.Server{Addr: *addr, Handler: portalHandler(trials, *web, version.LicensePublicKey, version.ReleaseDate, *download),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- srv.ListenAndServe() }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		return srv.Shutdown(shutdown)
	}
}

func portalHandler(trials http.Handler, web, key, date, download string) http.Handler {
	mux := http.NewServeMux()
	for _, file := range portalAssets {
		route := "/" + file
		if file == "index.html" {
			route = "/{$}"
		}
		path := filepath.Join(web, file)
		mux.HandleFunc("GET "+route, func(w http.ResponseWriter, r *http.Request) { http.ServeFile(w, r, path) })
	}
	mux.Handle("/api/v1/trials", trials)
	mux.Handle("/api/v1/trials/", trials)
	mux.HandleFunc("GET /api/v1/release", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"downloadUrl": download, "releaseDate": date})
	})
	mux.HandleFunc("POST /api/v1/licenses/verify", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		reply := func(code int, status string) {
			w.WriteHeader(code)
			json.NewEncoder(w).Encode(map[string]string{"status": status, "releaseDate": date})
		}
		if key == "" || date == "" {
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
		if err != nil || license.Verify(raw, key, date) != nil {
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
