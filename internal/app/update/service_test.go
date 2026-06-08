package update

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	updatehttp "teleflow/internal/adapters/http/update"
	updatesqlite "teleflow/internal/adapters/sqlite/update"
	"teleflow/internal/core/update/domain"
)

func newTestService(t *testing.T, appVersion string) *Service {
	t.Helper()
	repo, err := updatesqlite.NewRepository(filepath.Join(t.TempDir(), "updates.db"))
	if err != nil {
		t.Fatalf("NewRepository() error = %v", err)
	}
	t.Cleanup(func() {
		_ = repo.Close()
	})
	return NewService(repo, updatehttp.NewManifestFetcher(serverClient()), appVersion)
}

func serverClient() *http.Client {
	return &http.Client{}
}

func TestSaveManifestURLPersists(t *testing.T) {
	service := newTestService(t, "1.0.0")

	state, err := service.SaveManifestURL("https://updates.example.com/update.json")
	if err != nil {
		t.Fatalf("SaveManifestURL() error = %v", err)
	}
	if state.ManifestURL != "https://updates.example.com/update.json" {
		t.Fatalf("ManifestURL = %q", state.ManifestURL)
	}

	loaded, err := service.State()
	if err != nil {
		t.Fatalf("State() error = %v", err)
	}
	if loaded.ManifestURL != state.ManifestURL {
		t.Fatalf("loaded ManifestURL = %q, want %q", loaded.ManifestURL, state.ManifestURL)
	}
}

func TestCheckReportsAvailableManifestForCurrentPlatform(t *testing.T) {
	service := newTestService(t, "1.0.0")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{
			"version": "1.2.0",
			"release_notes": "Bug fixes",
			"platforms": {
				"%s": {
					"url": "https://updates.example.com/teleflow.zip",
					"size": 42,
					"checksum": "sha256:abc"
				}
			},
			"mandatory": true
		}`, platformKey())
	}))
	defer server.Close()

	if _, err := service.SaveManifestURL(server.URL); err != nil {
		t.Fatalf("SaveManifestURL() error = %v", err)
	}

	state, err := service.Check(context.Background())
	if err != nil {
		t.Fatalf("Check() error = %v", err)
	}
	if state.Status != domain.StatusAvailable {
		t.Fatalf("Status = %q", state.Status)
	}
	if !state.UpdateAvailable {
		t.Fatal("UpdateAvailable = false")
	}
	if state.RemoteVersion != "1.2.0" {
		t.Fatalf("RemoteVersion = %q", state.RemoteVersion)
	}
	if state.DownloadURL == "" || state.Checksum == "" || !state.Mandatory {
		t.Fatalf("state missing platform details: %+v", state)
	}
}

func TestSaveManifestURLResetsPreviousCheckStateWhenURLChanges(t *testing.T) {
	service := newTestService(t, "1.0.0")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{
			"version": "1.2.0",
			"platforms": {
				"%s": {
					"url": "https://updates.example.com/teleflow.zip"
				}
			}
		}`, platformKey())
	}))
	defer server.Close()

	if _, err := service.SaveManifestURL(server.URL); err != nil {
		t.Fatalf("SaveManifestURL() error = %v", err)
	}
	checked, err := service.Check(context.Background())
	if err != nil {
		t.Fatalf("Check() error = %v", err)
	}
	if checked.Status != domain.StatusAvailable {
		t.Fatalf("Status = %q", checked.Status)
	}

	reset, err := service.SaveManifestURL("https://updates.example.com/other.json")
	if err != nil {
		t.Fatalf("SaveManifestURL() error = %v", err)
	}
	if reset.Status != domain.StatusIdle {
		t.Fatalf("Status after URL change = %q, want idle", reset.Status)
	}
	if reset.RemoteVersion != "" || reset.UpdateAvailable || reset.DownloadURL != "" {
		t.Fatalf("stale check state was not cleared: %+v", reset)
	}
}

func TestCheckStoresErrorWhenManifestURLMissing(t *testing.T) {
	service := newTestService(t, "1.0.0")

	state, err := service.Check(context.Background())
	if err != nil {
		t.Fatalf("Check() error = %v", err)
	}
	if state.Status != domain.StatusError {
		t.Fatalf("Status = %q", state.Status)
	}
	if state.Error == "" {
		t.Fatal("Error is empty")
	}

	loaded, err := service.State()
	if err != nil {
		t.Fatalf("State() error = %v", err)
	}
	if loaded.Error == "" {
		t.Fatal("persisted Error is empty")
	}
}

func TestCheckStoresHTTPErrorState(t *testing.T) {
	service := newTestService(t, "1.0.0")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "not found", http.StatusNotFound)
	}))
	defer server.Close()

	if _, err := service.SaveManifestURL(server.URL); err != nil {
		t.Fatalf("SaveManifestURL() error = %v", err)
	}

	state, err := service.Check(context.Background())
	if err != nil {
		t.Fatalf("Check() error = %v", err)
	}
	if state.Status != domain.StatusError {
		t.Fatalf("Status = %q", state.Status)
	}
	if state.Error == "" {
		t.Fatal("Error is empty")
	}

	loaded, err := service.State()
	if err != nil {
		t.Fatalf("State() error = %v", err)
	}
	if loaded.Status != domain.StatusError || loaded.Error == "" {
		t.Fatalf("persisted state missing error: %+v", loaded)
	}
}
