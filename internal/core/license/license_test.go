package license_test

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"

	"teleflow/internal/core/license"
)

func TestIssueEntitlesNamedUserToPurchasedReleaseAndFirstYear(t *testing.T) {
	t.Parallel()
	key := testKey(1)
	raw, err := license.Issue(key, "신뢰 사용자", "2024-02-29", "2024-02-10")
	if err != nil {
		t.Fatal(err)
	}
	var seat struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(payload(t, raw), &seat); err != nil {
		t.Fatal(err)
	}
	if seat.Name != "신뢰 사용자" {
		t.Fatalf("named seat = %q", seat.Name)
	}
	checkReleases(t, raw, publicKey(key), map[string]bool{
		"2024-02-09": false,
		"2024-02-10": true,
		"2024-02-11": false,
		"2024-02-29": true,
		"2025-02-27": true,
		"2025-02-28": false,
		"2025-03-01": false,
	})
}

func TestVerifyRejectsWrongKeyAndTamperedPayload(t *testing.T) {
	t.Parallel()
	key := testKey(1)
	raw, err := license.Issue(key, "Ada Lovelace", "2025-01-01", "2025-01-01")
	if err != nil {
		t.Fatal(err)
	}
	parts := bytes.Split(raw, []byte("."))
	parts[1] = []byte(base64.RawURLEncoding.EncodeToString(bytes.ReplaceAll(payload(t, raw), []byte("Ada Lovelace"), []byte("Different User"))))
	for _, tc := range []struct {
		name string
		raw  []byte
		pub  string
	}{
		{"wrong key", raw, publicKey(testKey(2))},
		{"tampered name", bytes.Join(parts, []byte(".")), publicKey(key)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := license.Verify(tc.raw, tc.pub, "2025-01-01"); err == nil || !strings.Contains(err.Error(), "signature") {
				t.Fatalf("Verify error = %v, want a signature failure", err)
			}
		})
	}
}

func TestRenewExtendsActiveCoverageThenPreservesLapse(t *testing.T) {
	t.Parallel()
	key := testKey(1)
	raw, err := license.Issue(key, "Ada Lovelace", "2023-01-31", "2023-01-30")
	if err != nil {
		t.Fatal(err)
	}
	early, err := license.Renew(raw, key, "2023-09-02")
	if err != nil {
		t.Fatal(err)
	}
	checkReleases(t, early, publicKey(key), map[string]bool{
		"2023-01-30": true,
		"2024-01-31": true,
		"2025-01-30": true,
		"2025-01-31": false,
	})
	atEnd, err := license.Renew(early, key, "2025-01-31")
	if err != nil {
		t.Fatal(err)
	}
	checkReleases(t, atEnd, publicKey(key), map[string]bool{
		"2025-01-31": true,
		"2026-01-30": true,
		"2026-01-31": false,
	})
	late, err := license.Renew(atEnd, key, "2026-03-31")
	if err != nil {
		t.Fatal(err)
	}
	checkReleases(t, late, publicKey(key), map[string]bool{
		"2023-01-30": true,
		"2026-01-30": true,
		"2026-01-31": false,
		"2026-03-30": false,
		"2026-03-31": true,
		"2027-03-30": true,
		"2027-03-31": false,
	})
	if _, err := license.Renew(raw, testKey(2), "2024-01-31"); err == nil || !strings.Contains(err.Error(), "signature") {
		t.Fatalf("Renew error = %v, want a signature failure", err)
	}
}

func TestRejectsInvalidDatesAndMalformedInputs(t *testing.T) {
	t.Parallel()
	key := testKey(1)
	for _, tc := range []struct {
		name, purchase, release, want string
	}{
		{" ", "2025-01-01", "2024-01-01", "name"},
		{"Ada\nLovelace", "2025-01-01", "2024-01-01", "name"},
		{"Ada", "2025-02-29", "2024-01-01", "purchase date"},
		{"Ada", "2025-1-01", "2024-01-01", "purchase date"},
		{"Ada", "0000-01-01", "0000-01-01", "purchase date"},
		{"Ada", "9999-01-01", "9999-01-01", "purchase date"},
		{"Ada", "2025-01-01", "2025-01-02", "purchased release date"},
	} {
		if _, err := license.Issue(key, tc.name, tc.purchase, tc.release); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("Issue(%q, %q, %q) error = %v, want %s", tc.name, tc.purchase, tc.release, err, tc.want)
		}
	}
	raw, err := license.Issue(key, "Ada", "2025-01-01", "2025-01-01")
	if err != nil {
		t.Fatal(err)
	}
	pub := publicKey(key)
	for _, tc := range []struct {
		raw      []byte
		pub, day string
		want     string
	}{
		{raw, pub, "2025-01-01T00:00:00Z", "release date"},
		{raw, pub, "2025-04-31", "release date"},
		{raw, pub + "\n", "2025-01-01", "public key"},
		{append(bytes.Clone(raw), []byte("extra")...), pub, "2025-01-01", "format"},
		{bytes.Repeat([]byte("A"), 1<<20), pub, "2025-01-01", "size"},
	} {
		if err := license.Verify(tc.raw, tc.pub, tc.day); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("Verify error = %v, want %s", err, tc.want)
		}
	}
	for _, day := range []string{"2024-12-31", "2026-02-29", "9999-01-01"} {
		if _, err := license.Renew(raw, key, day); err == nil || !strings.Contains(err.Error(), "renewal date") {
			t.Errorf("Renew(%q) error = %v, want renewal date failure", day, err)
		}
	}
}

func TestVerifyRejectsInvalidEdwardsPublicKeys(t *testing.T) {
	t.Parallel()
	raw, err := license.Issue(testKey(1), "Ada", "2025-01-01", "2025-01-01")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		key  [32]byte
	}{
		{"small-order point", [32]byte{}},
		{"identity", [32]byte{0: 1}},
		{"noncanonical identity", [32]byte{0: 1, 31: 0x80}},
		{"invalid point", [32]byte{0: 2}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			key := base64.RawURLEncoding.EncodeToString(tc.key[:])
			if err := license.Verify(raw, key, "2025-01-01"); err == nil || !strings.Contains(err.Error(), "public key") {
				t.Fatalf("Verify error = %v, want invalid public key", err)
			}
		})
	}
}

func TestVerifyRejectsAmbiguousSignedClaims(t *testing.T) {
	t.Parallel()
	key := testKey(1)
	for _, tc := range []struct {
		name, body string
	}{
		{"duplicate name", `{"name":"Ada","name":"Grace","purchased_release":"2025-01-01","last_payment":"2025-01-01","windows":[{"from":"2025-01-01","until":"2026-01-01"}]}`},
		{"unknown field", `{"name":"Ada","purchased_release":"2025-01-01","last_payment":"2025-01-01","windows":[{"from":"2025-01-01","until":"2026-01-01"}],"unknown":true}`},
		{"empty windows", `{"name":"Ada","purchased_release":"2025-01-01","last_payment":"2025-01-01","windows":[]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			msg := []byte("teleflow-pro-v1." + base64.RawURLEncoding.EncodeToString([]byte(tc.body)))
			sig := ed25519.Sign(key, msg)
			raw := base64.RawURLEncoding.AppendEncode(append(msg, '.'), sig)
			if err := license.Verify(raw, publicKey(key), "2025-01-01"); err == nil || !strings.Contains(err.Error(), "claims") {
				t.Fatalf("Verify error = %v, want invalid claims", err)
			}
		})
	}
}

func checkReleases(t *testing.T, raw []byte, pub string, days map[string]bool) {
	t.Helper()
	for day, allowed := range days {
		err := license.Verify(raw, pub, day)
		if allowed && err != nil || !allowed && (err == nil || !strings.Contains(err.Error(), "not covered")) {
			t.Errorf("Verify release %s = %v, want covered = %v", day, err, allowed)
		}
	}
}

func payload(t *testing.T, raw []byte) []byte {
	t.Helper()
	parts := bytes.Split(raw, []byte("."))
	if len(parts) != 3 {
		t.Fatal("license must contain signed claims")
	}
	b, err := base64.RawURLEncoding.DecodeString(string(parts[1]))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func testKey(b byte) ed25519.PrivateKey {
	return ed25519.NewKeyFromSeed(bytes.Repeat([]byte{b}, ed25519.SeedSize))
}

func publicKey(key ed25519.PrivateKey) string {
	return base64.RawURLEncoding.EncodeToString(key.Public().(ed25519.PublicKey))
}
