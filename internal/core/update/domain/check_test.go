package domain

import (
	"testing"
	"time"
)

func TestNewCheckedStateReportsAvailableUpdateForPlatformAsset(t *testing.T) {
	checkedAt := time.Date(2026, 6, 9, 1, 2, 3, 0, time.UTC)
	manifest := Manifest{
		Version:      "1.2.0",
		ReleaseNotes: "Bug fixes",
		Platforms: map[string]PlatformAsset{
			"linux-amd64": {
				URL:      "https://updates.example.com/teleflow.zip",
				Size:     42,
				Checksum: "sha256:abc",
			},
		},
		Mandatory: true,
	}

	state := NewCheckedState("1.0.0", "https://updates.example.com/update.json", "linux-amd64", checkedAt, manifest)

	if state.Status != StatusAvailable {
		t.Fatalf("Status = %q, want %q", state.Status, StatusAvailable)
	}
	if !state.UpdateAvailable {
		t.Fatal("UpdateAvailable = false")
	}
	if state.RemoteVersion != "1.2.0" {
		t.Fatalf("RemoteVersion = %q", state.RemoteVersion)
	}
	if state.DownloadURL == "" || state.Size != 42 || state.Checksum == "" || !state.Mandatory {
		t.Fatalf("state missing manifest details: %+v", state)
	}
}

func TestNewCheckedStateReportsCurrentWhenManifestVersionIsNotNewer(t *testing.T) {
	state := NewCheckedState("1.2.0", "https://updates.example.com/update.json", "linux-amd64", time.Now(), Manifest{
		Version: "1.2.0",
		Platforms: map[string]PlatformAsset{
			"linux-amd64": {URL: "https://updates.example.com/teleflow.zip"},
		},
	})

	if state.Status != StatusCurrent {
		t.Fatalf("Status = %q, want %q", state.Status, StatusCurrent)
	}
	if state.UpdateAvailable {
		t.Fatal("UpdateAvailable = true")
	}
}

func TestNewCheckedStateRejectsMissingVersionAndMissingAsset(t *testing.T) {
	missingVersion := NewCheckedState("1.0.0", "https://updates.example.com/update.json", "linux-amd64", time.Now(), Manifest{
		Platforms: map[string]PlatformAsset{"linux-amd64": {URL: "https://updates.example.com/teleflow.zip"}},
	})
	if missingVersion.Status != StatusError || missingVersion.Error != "manifest version is empty" {
		t.Fatalf("missing version state = %+v", missingVersion)
	}

	missingAsset := NewCheckedState("1.0.0", "https://updates.example.com/update.json", "linux-arm64", time.Now(), Manifest{
		Version:   "1.2.0",
		Platforms: map[string]PlatformAsset{"linux-amd64": {URL: "https://updates.example.com/teleflow.zip"}},
	})
	if missingAsset.Status != StatusError || missingAsset.Error != "manifest has no asset for platform linux-arm64" {
		t.Fatalf("missing asset state = %+v", missingAsset)
	}
}

func TestCompareVersionsHandlesPrefixesAndPrereleases(t *testing.T) {
	tests := []struct {
		name  string
		left  string
		right string
		want  int
	}{
		{name: "newer patch", left: "v1.2.1", right: "1.2.0", want: 1},
		{name: "older minor", left: "1.1.9", right: "1.2.0", want: -1},
		{name: "release newer than prerelease", left: "1.2.0", right: "1.2.0-beta.1", want: 1},
		{name: "same", left: "1.2.0", right: "v1.2.0", want: 0},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := CompareVersions(tt.left, tt.right); got != tt.want {
				t.Fatalf("CompareVersions(%q, %q) = %d, want %d", tt.left, tt.right, got, tt.want)
			}
		})
	}
}
