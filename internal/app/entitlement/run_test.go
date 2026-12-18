package entitlement

import (
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"teleflow/internal/core/license"
	"teleflow/internal/version"
)

func TestRunEntitlementUsesConfigFileUnlessOverridden(t *testing.T) {
	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Cleanup(func() { version.LicensePublicKey, version.ReleaseDate = key, date })
	private := ed25519.NewKeyFromSeed(make([]byte, ed25519.SeedSize))
	public := base64.RawURLEncoding.EncodeToString(private.Public().(ed25519.PublicKey))
	raw, err := license.Issue(private, "Example Seat", "2020-02-29", "2020-02-29")
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("XDG_CONFIG_HOME", dir)
	t.Setenv("AppData", dir)
	configDir, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	defaultDir := filepath.Join(configDir, "teleflow")
	if err := os.MkdirAll(defaultDir, 0o700); err != nil {
		t.Fatal(err)
	}
	defaultPath := filepath.Join(defaultDir, "license.tfl")
	if err := os.WriteFile(defaultPath, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	overridePath := filepath.Join(dir, "ci-license.tfl")
	if err := os.WriteFile(overridePath, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	invalidPath := filepath.Join(dir, "invalid.tfl")
	if err := os.WriteFile(invalidPath, []byte("sensitive license payload"), 0o600); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name, key, date, path string
		wantAllowed           bool
	}{
		{"developer build", "", "", invalidPath, true},
		{"entitled retired release", public, "2020-02-29", "", true},
		{"override", public, "2020-02-29", overridePath, true},
		{"missing override does not fall back", public, "2020-02-29", filepath.Join(dir, "missing.tfl"), false},
		{"invalid override does not fall back", public, "2020-02-29", invalidPath, false},
		{"uncovered release", public, "2024-02-29", "", false},
		{"missing public key", "", "2020-02-29", "", false},
		{"missing release date", public, "", "", false},
		{"malformed public key", "not a public key", "2020-02-29", "", false},
		{"malformed release date", public, "2020-02-30", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			version.LicensePublicKey, version.ReleaseDate = tc.key, tc.date
			t.Setenv("TELEFLOW_LICENSE_FILE", tc.path)
			err := CheckRun(t.Context())
			if tc.wantAllowed {
				if err != nil {
					t.Fatalf("entitled run denied: %v", err)
				}
			} else if !errors.Is(err, ErrProLicenseRequired) || errors.Unwrap(err) != nil {
				t.Fatalf("unentitled run should give only a generic license error: %v", err)
			}
		})
	}
}
