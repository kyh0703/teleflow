package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"teleflow/internal/core/license"
)

func TestIssuePaidBindsCheckoutReceiptAndPreservesArchive(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	archive := t.TempDir()
	private, public := filepath.Join(dir, "signer"), filepath.Join(dir, "verifier")
	runOK(t, "keygen", "--private", private, "--public", public)
	receipt := filepath.Join("testdata", "paid-checkout-receipt.json")
	var stdout bytes.Buffer
	if err := runCommand(paidIssueArgs(private, receipt, archive, "2026-01-01"), &stdout); err != nil {
		t.Fatal(err)
	}
	if stdout.Len() != 0 {
		t.Fatal("paid issue must only write the archived license")
	}

	out := filepath.Join(archive, "cs_test_mockcheckoutA1.tfl")
	original := read(t, out)
	if runtime.GOOS != "windows" {
		info, err := os.Stat(out)
		if err != nil {
			t.Fatal(err)
		}
		if got := info.Mode().Perm(); got != 0600 {
			t.Errorf("archived license mode = %04o, want 0600", got)
		}
	}
	pub := publicKeyArgument(t, public)
	for _, date := range []string{"2026-01-01", "2026-02-10", "2027-02-09"} {
		if err := license.VerifySandbox(original, pub, date); err != nil {
			t.Errorf("verify covered release %s: %v", date, err)
		}
	}
	for _, date := range []string{"2026-02-09", "2027-02-10"} {
		if err := license.VerifySandbox(original, pub, date); err == nil || !strings.Contains(err.Error(), "not covered") {
			t.Errorf("verify uncovered release %s = %v, want not covered", date, err)
		}
	}
	_, encoded, ok := bytes.Cut(original, []byte("."))
	encoded, _, hasSignature := bytes.Cut(encoded, []byte("."))
	if !ok || !hasSignature {
		t.Fatal("expected a signed license envelope")
	}
	payload, err := base64.RawURLEncoding.DecodeString(string(encoded))
	if err != nil {
		t.Fatal(err)
	}
	var claims struct {
		Name        string `json:"name"`
		LastPayment string `json:"last_payment"`
	}
	if err := json.Unmarshal(payload, &claims); err != nil {
		t.Fatal(err)
	}
	if claims.Name != "Élodie Checkout" || claims.LastPayment != "2026-02-10" {
		t.Fatalf("license did not bind the receipt buyer and purchase date: %+v", claims)
	}
	if bytes.Contains(payload, []byte("buyer@example.test")) {
		t.Fatal("delivery license included the private receipt email")
	}

	err = runCommand(paidIssueArgs(private, receipt, archive, "2026-01-02"), &stdout)
	if !errors.Is(err, fs.ErrExist) || stdout.Len() != 0 {
		t.Fatalf("duplicate paid issue = %v, want exclusive archive collision without output", err)
	}
	if !bytes.Equal(read(t, out), original) {
		t.Fatal("duplicate paid issue changed the original license")
	}
	entries, err := os.ReadDir(archive)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatal("duplicate paid issue wrote another archive entry")
	}
}

func TestIssueLivePaidProducesOnlyProductionLicenseAndPreservesArchive(t *testing.T) {
	t.Parallel()
	dir, archive := t.TempDir(), t.TempDir()
	private, public := filepath.Join(dir, "signer"), filepath.Join(dir, "verifier")
	runOK(t, "keygen", "--private", private, "--public", public)
	receipt := livePaidReceiptFixture(t, dir)
	issue := func(release string) error {
		return run([]string{"issue-live-paid", "--private", private, "--receipt", receipt, "--release-date", release, "--out-dir", archive, "--confirm-checked"})
	}
	if err := issue("2026-01-01"); err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(archive, "cs_live_mockliveA1.tfl")
	original := read(t, out)
	pub := publicKeyArgument(t, public)
	for _, date := range []string{"2026-01-01", "2026-02-10", "2027-02-09"} {
		if err := license.Verify(original, pub, date); err != nil {
			t.Errorf("verify production license for %s: %v", date, err)
		}
	}
	if err := license.Verify(original, pub, "2027-02-10"); err == nil || !strings.Contains(err.Error(), "not covered") {
		t.Errorf("verify production license after paid update window = %v, want not covered", err)
	}
	if err := license.VerifySandbox(original, pub, "2026-01-01"); err == nil {
		t.Error("production license was accepted by the sandbox verifier using the same key")
	}
	if err := issue("2026-01-02"); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("duplicate live issue = %v, want exclusive archive collision", err)
	}
	if !bytes.Equal(read(t, out), original) {
		t.Fatal("duplicate live issue changed the archived license")
	}
	entries, err := os.ReadDir(archive)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatal("duplicate live issue wrote another archive entry")
	}
}

func TestPaidIssuanceRejectsWrongReceiptRoleOrMissingConfirmation(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	private, public := filepath.Join(dir, "signer"), filepath.Join(dir, "verifier")
	runOK(t, "keygen", "--private", private, "--public", public)
	testReceipt := filepath.Join("testdata", "paid-checkout-receipt.json")
	liveReceipt := livePaidReceiptFixture(t, dir)
	for _, tc := range []struct {
		name, command, receipt, confirm, wantError string
	}{
		{"live receipt in sandbox command", "issue-paid", liveReceipt, "", "test Checkout receipt"},
		{"test receipt in live command", "issue-live-paid", testReceipt, "--confirm-checked=true", "live Checkout receipt"},
		{"confirmation omitted", "issue-live-paid", liveReceipt, "", "--confirm-checked"},
		{"confirmation false", "issue-live-paid", liveReceipt, "--confirm-checked=false", "--confirm-checked"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			archive := t.TempDir()
			args := []string{tc.command, "--private", private, "--receipt", tc.receipt, "--release-date", "2026-01-01", "--out-dir", archive}
			if tc.confirm != "" {
				args = append(args, tc.confirm)
			}
			var stdout bytes.Buffer
			err := runCommand(args, &stdout)
			if err == nil || !strings.Contains(err.Error(), tc.wantError) || stdout.Len() != 0 {
				t.Fatalf("paid issue = %v, want %q error without stdout", err, tc.wantError)
			}
			entries, err := os.ReadDir(archive)
			if err != nil {
				t.Fatal(err)
			}
			if len(entries) != 0 {
				t.Fatal("rejected checkout wrote a license")
			}
		})
	}
}

func livePaidReceiptFixture(t *testing.T, dir string) string {
	t.Helper()
	const body = `{"sessionId":"cs_live_mockliveA1","buyerName":"Live Checkout Fixture","buyerEmail":"live@example.test","purchaseDate":"2026-02-10","paymentLinkId":"plink_mockliveA1","priceId":"price_mockliveA1","amountMinor":29900,"currency":"usd"}`
	path := filepath.Join(dir, "live-checkout-receipt.json")
	if err := os.WriteFile(path, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestIssuePaidRejectsInvalidReceiptsWithoutDisclosure(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	private, public := filepath.Join(dir, "signer"), filepath.Join(dir, "verifier")
	runOK(t, "keygen", "--private", private, "--public", public)
	fixture := string(read(t, filepath.Join("testdata", "paid-checkout-receipt.json")))
	body := strings.TrimSpace(fixture)
	for _, tc := range []struct {
		name        string
		input       string
		key         string
		releaseDate string
		extra       []string
		wantError   string
	}{
		{name: "wrong total", input: strings.Replace(body, `29900`, `29899`, 1), wantError: "receipt"},
		{name: "wrong currency", input: strings.Replace(body, `"usd"`, `"eur"`, 1), wantError: "receipt"},
		{name: "path traversal", input: strings.Replace(body, `mockcheckoutA1`, `/../../escaped`, 1), wantError: "receipt"},
		{name: "missing purchaser name", input: strings.Replace(body, `"Élodie Checkout"`, `null`, 1), wantError: "receipt"},
		{name: "missing purchaser email", input: strings.Replace(body, `"buyer@example.test"`, `""`, 1), wantError: "receipt"},
		{name: "unknown key is not echoed", input: `{"buyer@example.test":true,` + body[1:], wantError: "receipt"},
		{name: "case variant key", input: strings.Replace(body, `"sessionId"`, `"SessionId"`, 1), wantError: "receipt"},
		{name: "escaped duplicate keys", input: `{"\u0061mountMinor":1,` + body[1:], wantError: "receipt"},
		{name: "trailing JSON", input: body + ` {}`, wantError: "receipt"},
		{name: "oversized valid JSON", input: body + strings.Repeat(" ", 1<<20), wantError: "receipt"},
		{name: "public key role", input: body, key: public, wantError: "private key"},
		{name: "release after purchase", input: body, releaseDate: "2026-02-11", wantError: "release date"},
		{name: "arbitrary output not accepted", input: body, extra: []string{"--out", filepath.Join(dir, "arbitrary.tfl")}, wantError: "Usage"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			archive := t.TempDir()
			receipt := filepath.Join(archive, "buyer@example.test.json")
			if err := os.WriteFile(receipt, []byte(tc.input), 0600); err != nil {
				t.Fatal(err)
			}
			key := tc.key
			if key == "" {
				key = private
			}
			releaseDate := tc.releaseDate
			if releaseDate == "" {
				releaseDate = "2026-01-01"
			}
			var stdout bytes.Buffer
			err := runCommand(append(paidIssueArgs(key, receipt, archive, releaseDate), tc.extra...), &stdout)
			if err == nil || !strings.Contains(err.Error(), tc.wantError) || stdout.Len() != 0 {
				t.Fatalf("paid issue = %v, want %q error without stdout", err, tc.wantError)
			}
			for _, sensitive := range []string{"buyer@example.test", "Élodie Checkout", "-----BEGIN"} {
				if strings.Contains(err.Error(), sensitive) {
					t.Fatal("paid issue error exposed receipt or key material")
				}
			}
			entries, err := os.ReadDir(archive)
			if err != nil {
				t.Fatal(err)
			}
			if len(entries) != 1 || entries[0].Name() != filepath.Base(receipt) {
				t.Fatal("invalid input wrote an archived license")
			}
			if len(tc.extra) != 0 {
				if _, err := os.Stat(tc.extra[1]); !errors.Is(err, fs.ErrNotExist) {
					t.Fatalf("invalid output path produced a license: %v", err)
				}
			}
		})
	}
}

func paidIssueArgs(private, receipt, archive, releaseDate string) []string {
	return []string{"issue-paid", "--private", private, "--receipt", receipt, "--release-date", releaseDate, "--out-dir", archive}
}

func TestIssuePaidRedactsPrivatePathsOnFileErrors(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	private, public := filepath.Join(dir, "signer"), filepath.Join(dir, "verifier")
	runOK(t, "keygen", "--private", private, "--public", public)
	receipt := filepath.Join("testdata", "paid-checkout-receipt.json")
	missing := filepath.Join(dir, "buyer@example.test")
	for _, tc := range []struct {
		name string
		args []string
	}{
		{"receipt", paidIssueArgs(private, missing, dir, "2026-01-01")},
		{"issue archive", paidIssueArgs(private, receipt, missing, "2026-01-01")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var stdout bytes.Buffer
			err := runCommand(tc.args, &stdout)
			if !errors.Is(err, fs.ErrNotExist) || !strings.Contains(err.Error(), tc.name) || stdout.Len() != 0 {
				t.Fatalf("paid issue = %v, want %s file error without stdout", err, tc.name)
			}
			if strings.Contains(err.Error(), "buyer@example.test") {
				t.Fatal("file error disclosed a private path")
			}
		})
	}
}
