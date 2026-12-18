package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"teleflow/internal/core/license"
)

func TestIssuerWritesLicensesVerifiedByRelease(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	private, public := filepath.Join(dir, "key"), filepath.Join(dir, "key.pub")
	original, renewed := filepath.Join(dir, "original.license"), filepath.Join(dir, "renewed.license")
	runOK(t, "keygen", "--private", private, "--public", public)
	runOK(t, "issue", "--private", private, "--name", "Ada Lovelace", "--purchase-date", "2025-01-31", "--release-date", "2025-01-20", "--out", original)
	runOK(t, "renew", "--private", private, "--license", original, "--renewal-date", "2026-03-05", "--out", renewed)
	pub := publicKeyArgument(t, public)
	for _, day := range []string{"2025-01-20", "2026-03-05"} {
		if err := license.Verify(read(t, renewed), pub, day); err != nil {
			t.Errorf("Verify(%s) = %v", day, err)
		}
	}
	if err := license.Verify(read(t, renewed), pub, "2026-02-01"); err == nil || !strings.Contains(err.Error(), "not covered") {
		t.Errorf("gap release error = %v, want not covered", err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(private)
		if err != nil {
			t.Fatal(err)
		}
		if mode := info.Mode().Perm(); mode != 0600 {
			t.Errorf("private key mode = %04o, want 0600", mode)
		}
	}
}

func TestIssuerNeverOverwritesExistingFiles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	private, public := filepath.Join(dir, "key"), filepath.Join(dir, "key.pub")
	existing := filepath.Join(dir, "existing")
	if err := os.WriteFile(existing, []byte("keep me"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := run([]string{"keygen", "--private", private, "--public", existing}); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("keygen with existing public path: %v, want exclusive write error", err)
	}
	if _, err := os.Stat(private); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("keygen left an orphan private key: %v", err)
	}
	runOK(t, "keygen", "--private", private, "--public", public)
	oldPrivate := read(t, private)
	if err := run([]string{"keygen", "--private", private, "--public", existing}); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("keygen with existing private path: %v, want exclusive write error", err)
	}
	if !bytes.Equal(read(t, private), oldPrivate) {
		t.Fatal("existing private key changed")
	}
	issue := []string{"issue", "--private", private, "--name", "Ada Lovelace", "--purchase-date", "2025-01-01", "--release-date", "2025-01-01", "--out"}
	if err := run(append(issue, existing)); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("issue with existing output: %v, want exclusive write error", err)
	}
	if string(read(t, existing)) != "keep me" {
		t.Fatal("existing file changed")
	}
	original := filepath.Join(dir, "original.license")
	runOK(t, append(issue, original)...)
	oldLicense := read(t, original)
	if err := run([]string{"renew", "--private", private, "--license", original, "--renewal-date", "2026-01-01", "--out", original}); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("renew over original file: %v, want exclusive write error", err)
	}
	if !bytes.Equal(read(t, original), oldLicense) {
		t.Fatal("original license changed")
	}
}

func TestIssuerRejectsOversizedKeyWithoutEchoingIt(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	key, out := filepath.Join(dir, "key"), filepath.Join(dir, "out.license")
	secret := strings.Repeat("test-not-a-key", 100)
	if err := os.WriteFile(key, []byte(secret), 0600); err != nil {
		t.Fatal(err)
	}
	err := run([]string{"issue", "--private", key, "--name", "Ada Lovelace", "--purchase-date", "2025-01-01", "--release-date", "2025-01-01", "--out", out})
	if err == nil || !strings.Contains(err.Error(), "size") || strings.Contains(err.Error(), "test-not-a-key") {
		t.Fatalf("expected a redacted key size error, got %v", err)
	}
	if _, err := os.Stat(out); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("invalid key produced an output: %v", err)
	}
}

func TestBuildFlagsPinTrialOrigin(t *testing.T) {
	dir := t.TempDir()
	public := filepath.Join(dir, "key.pub")
	runOK(t, "keygen", "--private", filepath.Join(dir, "key"), "--public", public)
	args := []string{"build-flags", "--public", public, "--release-date", "2026-04-01", "--license-server"}
	var out bytes.Buffer
	if err := runCommand(append(args, "https://license.example.com"), &out); err != nil || !strings.Contains(out.String(), " -X teleflow/internal/version.LicenseServerURL=https://license.example.com\n") {
		t.Fatalf("trial origin missing: %v, %q", err, out.String())
	}
	for _, origin := range []string{"http://license.example.com", "https://user@host", "https://host/path", "https://host/?token=secret", "https://host -X a=b", "https://host:99999"} {
		out.Reset()
		if runCommand(append(args, origin), &out) == nil || out.Len() != 0 {
			t.Errorf("accepted unsafe trial origin %q", origin)
		}
	}
}

func TestBuildFlagsValidateMetadataBeforeEmittingIt(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	private, public := filepath.Join(dir, "key"), filepath.Join(dir, "key.pub")
	runOK(t, "keygen", "--private", private, "--public", public)
	pub := publicKeyArgument(t, public)
	if err := os.Remove(private); err != nil {
		t.Fatal(err)
	}
	var stdout bytes.Buffer
	err := runCommand([]string{"build-flags", "--public", public, "--release-date", "2028-02-29"}, &stdout)
	if err != nil {
		t.Fatal(err)
	}
	want := "-X teleflow/internal/version.LicensePublicKey=" + pub + " -X teleflow/internal/version.ReleaseDate=2028-02-29\n"
	if stdout.String() != want {
		t.Fatalf("build flags = %q, want %q", stdout.String(), want)
	}
	stdout.Reset()
	err = runCommand([]string{"build-flags", "--public", public, "--release-date", "2027-02-29"}, &stdout)
	if err == nil || !strings.Contains(err.Error(), "release date") || stdout.Len() != 0 {
		t.Fatalf("invalid date: stdout = %q, error = %v", stdout.String(), err)
	}
	if err := os.WriteFile(public, pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: []byte{0, 1, 2}}), 0644); err != nil {
		t.Fatal(err)
	}
	err = runCommand([]string{"build-flags", "--public", public, "--release-date", "2028-02-29"}, &stdout)
	if err == nil || !strings.Contains(err.Error(), "public key") || stdout.Len() != 0 {
		t.Fatalf("invalid public key: stdout = %q, error = %v", stdout.String(), err)
	}
}

func TestIssuerRejectsSwappedAndUntaggedKeyFiles(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	private, public := filepath.Join(dir, "signer"), filepath.Join(dir, "verifier")
	runOK(t, "keygen", "--private", private, "--public", public)
	_, key, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer clear(key)
	legacy := filepath.Join(dir, "role-ambiguous-key")
	if err := os.WriteFile(legacy, []byte(base64.RawURLEncoding.EncodeToString(key.Public().(ed25519.PublicKey))+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	mixed := filepath.Join(dir, "mixed-key-bundle")
	privateData := read(t, private)
	defer clear(privateData)
	mixedData := append(read(t, public), privateData...)
	defer clear(mixedData)
	if err := os.WriteFile(mixed, mixedData, 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		args []string
	}{
		{"private file sent to the build", []string{"build-flags", "--public", private, "--release-date", "2026-01-01"}},
		{"role-ambiguous file sent to the build", []string{"build-flags", "--public", legacy, "--release-date", "2026-01-01"}},
		{"mixed public and private file sent to the build", []string{"build-flags", "--public", mixed, "--release-date", "2026-01-01"}},
		{"public file sent to the signer", []string{"issue", "--private", public, "--name", "Example QA", "--purchase-date", "2026-01-01", "--release-date", "2026-01-01", "--out", filepath.Join(dir, "swapped.tfl")}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stdout bytes.Buffer
			if err := runCommand(tc.args, &stdout); err == nil || stdout.Len() != 0 {
				t.Fatal("wrong-role key must fail without writing to stdout")
			}
		})
	}
	if _, err := os.Stat(filepath.Join(dir, "swapped.tfl")); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("wrong-role key must not issue a license")
	}
}

func publicKeyArgument(t *testing.T, filename string) string {
	t.Helper()
	block, rest := pem.Decode(read(t, filename))
	if block == nil || block.Type != "PUBLIC KEY" || len(bytes.TrimSpace(rest)) != 0 {
		t.Fatal("issuer did not generate a standalone public key PEM")
	}
	parsed, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		t.Fatal(err)
	}
	key, ok := parsed.(ed25519.PublicKey)
	if !ok {
		t.Fatal("issuer did not generate an Ed25519 public key")
	}
	return base64.RawURLEncoding.EncodeToString(key)
}

func run(args []string) error {
	return runCommand(args, io.Discard)
}

func runOK(t *testing.T, args ...string) {
	t.Helper()
	if err := run(args); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, path string) []byte {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
