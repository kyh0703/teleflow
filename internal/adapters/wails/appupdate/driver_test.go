package appupdate

import (
	"context"
	"io"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"

	"teleflow/internal/app/update"
)

func TestAssetMatcherSelectsUpdaterArchiveForPlatform(t *testing.T) {
	assets := []github.ReleaseAsset{
		{Name: "TeleFlow-0.1.0-darwin-arm64.zip"},
		{Name: "TeleFlow-0.1.0-darwin-arm64.pkg"},
		{Name: "TeleFlow-0.1.0-darwin-arm64-update.zip"},
		{Name: "TeleFlow-0.1.0-linux-amd64-update.zip"},
	}
	index := AssetMatcher(updater.CheckRequest{Platform: "darwin", Arch: "arm64"}, assets)
	if index != 2 {
		t.Fatalf("index = %d, want 2", index)
	}
	index = AssetMatcher(updater.CheckRequest{Platform: "linux", Arch: "amd64"}, assets)
	if index != 3 {
		t.Fatalf("index = %d, want 3", index)
	}
	index = AssetMatcher(updater.CheckRequest{Platform: "windows", Arch: "amd64"}, assets)
	if index != -1 {
		t.Fatalf("index = %d, want -1", index)
	}
}

func TestProviderConfigUsesGitHubReleaseWithChecksumSidecar(t *testing.T) {
	cfg := providerConfig()
	if cfg.Repository != Repository {
		t.Fatalf("repository = %q, want %q", cfg.Repository, Repository)
	}
	if cfg.ChecksumAsset != "SHA256SUMS" {
		t.Fatalf("checksum asset = %q, want SHA256SUMS", cfg.ChecksumAsset)
	}
	if cfg.AssetMatcher == nil {
		t.Fatal("asset matcher is nil")
	}
}

func TestRequireChecksumRejectsReleaseWithoutSHA256Digest(t *testing.T) {
	if err := requireChecksum(&updater.Release{Version: "0.2.0"}); err == nil {
		t.Fatal("release without verification accepted")
	}
	if err := requireChecksum(&updater.Release{Version: "0.2.0", Verification: &updater.Verification{DigestAlgo: "sha512", Digest: []byte{1}}}); err == nil {
		t.Fatal("release without sha256 digest accepted")
	}
	if err := requireChecksum(&updater.Release{Version: "0.2.0", Verification: &updater.Verification{DigestAlgo: "sha256", Digest: make([]byte, 32)}}); err != nil {
		t.Fatalf("verified release rejected: %v", err)
	}
	if err := requireChecksum(&updater.Release{Version: "0.2.0", Verification: &updater.Verification{DigestAlgo: "sha256", Digest: []byte{1}}}); err == nil {
		t.Fatal("truncated sha256 digest accepted")
	}
	if err := requireChecksum(nil); err != nil {
		t.Fatalf("nil release (up to date) rejected: %v", err)
	}
}

func TestConfiguredProviderRejectsReleaseWithoutSHA256(t *testing.T) {
	provider, err := newProvider()
	if err != nil {
		t.Fatal(err)
	}
	// Wrapping must happen at provider level: Configure exposes this provider to Wails.
	if inner, ok := provider.(interface {
		Check(context.Context, updater.CheckRequest) (*updater.Release, error)
	}); !ok || inner == nil {
		t.Fatal("configured provider missing Check")
	}
	if _, wrapped := provider.(checksumProvider); !wrapped {
		t.Fatalf("configured provider = %T, want checksumProvider", provider)
	}
}

func TestDriverReportsUnavailableWithoutDesktopHost(t *testing.T) {
	driver := New()
	if _, err := driver.Check(t.Context()); err != ErrUnavailable {
		t.Fatalf("Check error = %v, want %v", err, ErrUnavailable)
	}
	if err := driver.DownloadAndInstall(t.Context()); err != ErrUnavailable {
		t.Fatalf("DownloadAndInstall error = %v", err)
	}
	if err := driver.Restart(t.Context()); err != ErrUnavailable {
		t.Fatalf("Restart error = %v", err)
	}
}

type fakeHost struct {
	events []string
}

func (h *fakeHost) Emit(name string, _ ...any) bool {
	h.events = append(h.events, name)
	return false
}
func (h *fakeHost) OnEvent(string, func(any)) func() { return func() {} }
func (h *fakeHost) OpenWindow(updater.WindowOptions) updater.WindowHandle {
	return nil
}
func (h *fakeHost) Quit() {}

type fakeProvider struct {
	release   *updater.Release
	downloads int
}

func (p *fakeProvider) Name() string { return "github" }

func (p *fakeProvider) Check(context.Context, updater.CheckRequest) (*updater.Release, error) {
	return p.release, nil
}

func (p *fakeProvider) Download(context.Context, *updater.Release, io.Writer, func(int64, int64)) error {
	p.downloads++
	return nil
}

type fakePrefs struct{}

func (fakePrefs) AutoUpdate() (bool, error) { return true, nil }
func (fakePrefs) SaveAutoUpdate(bool) error { return nil }

func TestAutoUpdateDoesNotDownloadReleaseWithoutChecksumThroughWails(t *testing.T) {
	inner := &fakeProvider{release: &updater.Release{
		Version:  "0.2.0",
		Artifact: updater.Artifact{Filename: "TeleFlow-0.2.0-darwin-arm64-update.zip"},
		Provider: "github",
		Metadata: map[string]any{},
	}}
	host := &fakeHost{}
	target := updater.New(host)
	if err := target.Init(updater.Config{
		CurrentVersion: "0.1.0",
		Providers:      []updater.Provider{checksumProvider{inner: inner}},
		Window:         updater.WindowNone,
		Platform:       "darwin",
		Arch:           "arm64",
	}); err != nil {
		t.Fatal(err)
	}
	service := update.NewService(fakePrefs{}, newDriver(target), "0.1.0")
	state, _ := service.CheckAndInstallIfAvailable(t.Context())
	if !strings.Contains(state.Error, ErrMissingChecksum.Error()) {
		t.Fatalf("state error = %q, want checksum error", state.Error)
	}
	if target.State() == updater.StateAvailable || target.State() == updater.StateDownloading || target.State() == updater.StateReady {
		t.Fatalf("unverified release progressed to %s", target.State())
	}
	if inner.downloads != 0 {
		t.Fatalf("downloaded unverified release %d times", inner.downloads)
	}
	if state.Status == "available" || state.UpdateAvailable {
		t.Fatalf("unverified release offered to the UI: %+v", state)
	}
	for _, name := range host.events {
		if name == updater.EventUpdateAvailable {
			t.Fatal("Wails emitted update-available for an unverified release")
		}
	}
}
