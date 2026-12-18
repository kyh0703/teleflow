package main

import (
	"bytes"
	"io/fs"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

var reservedAssetPrefixes = []string{"/assets/", "/wails/", "/call-audio/"}

func spaAssets(assets fs.FS) http.Handler {
	static := application.AssetFileServerFS(assets)
	index, err := findIndexHTML(assets)
	if err != nil {
		return static
	}
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		spa := isSPARoute(req)
		if !spa {
			static.ServeHTTP(w, req)
			return
		}
		capture := &notFoundCapture{ResponseWriter: w}
		static.ServeHTTP(capture, req)
		if capture.notFound {
			serveIndexHTML(w, req, index)
		}
	})
}

func isSPARoute(req *http.Request) bool {
	if req.Method != http.MethodGet && req.Method != http.MethodHead {
		return false
	}
	reqPath := req.URL.Path
	for _, prefix := range reservedAssetPrefixes {
		if strings.HasPrefix(reqPath, prefix) {
			return false
		}
	}
	last := path.Base(reqPath)
	return !strings.Contains(last, ".")
}

func findIndexHTML(assets fs.FS) ([]byte, error) {
	var found string
	err := fs.WalkDir(assets, ".", func(name string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			return nil
		}
		if entry.Name() == "index.html" && (found == "" || len(name) < len(found)) {
			found = name
		}
		return nil
	})
	if err != nil || found == "" {
		return nil, fs.ErrNotExist
	}
	return fs.ReadFile(assets, found)
}

func serveIndexHTML(w http.ResponseWriter, req *http.Request, index []byte) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, req, "index.html", time.Time{}, bytes.NewReader(index))
}

type notFoundCapture struct {
	http.ResponseWriter
	notFound bool
}

func (c *notFoundCapture) WriteHeader(status int) {
	if status == http.StatusNotFound {
		c.notFound = true
		return
	}
	c.ResponseWriter.WriteHeader(status)
}

func (c *notFoundCapture) Write(p []byte) (int, error) { return c.ResponseWriter.Write(p) }
