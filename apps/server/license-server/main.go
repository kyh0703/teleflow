package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"

	httplicenseportal "teleflow/internal/adapters/http/licenseportal"
	httptrial "teleflow/internal/adapters/http/trial"
	smtptrial "teleflow/internal/adapters/smtp/trial"
	sqlitetrial "teleflow/internal/adapters/sqlite/trial"
	trialapp "teleflow/internal/app/trial"
	"teleflow/internal/core/license"
	"teleflow/internal/version"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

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
	for _, file := range httplicenseportal.Assets {
		if info, err := os.Stat(filepath.Join(*web, file)); err != nil || !info.Mode().IsRegular() {
			return fmt.Errorf("missing portal asset %s", file)
		}
	}
	mailer, err := smtptrial.FromEnv()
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
	repo, err := sqlitetrial.New(db)
	if err != nil {
		return err
	}
	trials := httptrial.New(trialapp.New(repo, mailer, time.Now))
	handler := httplicenseportal.New(trials, httplicenseportal.Config{
		WebDir: *web, PublicKey: version.LicensePublicKey, ReleaseDate: version.ReleaseDate, DownloadURL: *download,
	})
	srv := http.Server{Addr: *addr, Handler: handler,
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
