package appupdate

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"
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
	if err := requireChecksum(&updater.Release{Version: "0.2.0", Verification: &updater.Verification{DigestAlgo: "sha256", Digest: []byte{1}}}); err != nil {
		t.Fatalf("verified release rejected: %v", err)
	}
	if err := requireChecksum(nil); err != nil {
		t.Fatalf("nil release (up to date) rejected: %v", err)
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
