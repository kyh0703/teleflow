package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"teleflow/internal/adapters/http/checkoutwebhook"
	"teleflow/internal/core/license"
)

func TestCheckoutToOfflineLicense(t *testing.T) {
	const (
		secret  = "whsec_checkout_integration_fixture_only"
		apiKey  = "rk_test_checkout_integration_fixture_only"
		session = "cs_test_TeleFlowCheckoutFixture"
		link    = "plink_TeleFlowCheckoutFixture"
		price   = "price_TeleFlowCheckoutFixture"
	)
	now := time.Date(2026, time.December, 12, 9, 10, 0, 0, time.UTC)
	root := t.TempDir()
	receipts, issued := filepath.Join(root, "receipts"), filepath.Join(root, "issued")
	for _, dir := range []string{receipts, issued} {
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	handler, err := checkoutwebhook.New(checkoutwebhook.Config{
		ReceiptsDir: receipts, PaymentLinkID: link, PriceID: price, WebhookSecret: secret, APIKey: apiKey,
		Now: func() time.Time { return now },
		Transport: checkoutSmokeTransport(func(r *http.Request) (*http.Response, error) {
			if r.Method != http.MethodGet || r.URL.Scheme != "https" || r.URL.Host != "api.stripe.com" ||
				r.URL.Path != "/v1/checkout/sessions/"+session || r.URL.Query().Get("expand[]") != "line_items" ||
				r.Header.Get("Authorization") != "Bearer "+apiKey {
				return nil, errors.New("unexpected Stripe API request")
			}
			body := fmt.Sprintf(`{"object":"checkout.session","id":%q,"livemode":false,"status":"complete","payment_status":"paid","mode":"payment","payment_link":%q,"currency":"usd","amount_subtotal":29900,"amount_total":32400,"total_details":{"amount_discount":0},"line_items":{"has_more":false,"data":[{"quantity":1,"currency":"usd","amount_subtotal":29900,"price":{"id":%q}}]},"customer_details":{"name":"Pilot Operator","email":"pilot@example.com"}}`, session, link, price)
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
		}),
	})
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	deliver := func(eventID, eventType string, validSignature bool) int {
		t.Helper()
		body := fmt.Sprintf(`{"id":%q,"object":"event","type":%q,"livemode":false,"created":%d,"data":{"object":{"object":"checkout.session","id":%q,"livemode":false,"status":"complete","payment_status":"paid"}}}`, eventID, eventType, now.Unix(), session)
		stamp := strconv.FormatInt(now.Unix(), 10)
		signerKey := secret
		if !validSignature {
			signerKey = "untrusted"
		}
		mac := hmac.New(sha256.New, []byte(signerKey))
		_, _ = io.WriteString(mac, stamp+"."+body)
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL+"/webhook/stripe", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Stripe-Signature", "t="+stamp+",v1="+hex.EncodeToString(mac.Sum(nil)))
		res, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		out, err := io.ReadAll(res.Body)
		if err != nil || bytes.Contains(out, []byte("pilot@example.com")) {
			t.Fatal("webhook returned customer data or an unreadable response")
		}
		return res.StatusCode
	}
	if status := deliver("evt_forged", "checkout.session.completed", false); status < 400 || status >= 500 {
		t.Fatalf("forged payment got HTTP %d", status)
	}
	receiptPath := filepath.Join(receipts, session+".json")
	if _, err := os.Stat(receiptPath); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("forged payment produced a receipt")
	}
	for _, tc := range []struct{ id, kind string }{
		{"evt_completed", "checkout.session.completed"},
		{"evt_completed", "checkout.session.completed"},
		{"evt_settled", "checkout.session.async_payment_succeeded"},
	} {
		if status := deliver(tc.id, tc.kind, true); status < 200 || status >= 300 {
			t.Fatalf("verified payment delivery got HTTP %d", status)
		}
	}
	entries, err := os.ReadDir(receipts)
	if err != nil || len(entries) != 1 || entries[0].Name() != session+".json" {
		t.Fatalf("duplicate payment delivery did not converge to one receipt: %v", err)
	}
	private, public := filepath.Join(root, "private.pem"), filepath.Join(root, "public.pem")
	runOK(t, "keygen", "--private", private, "--public", public)
	args := []string{"issue-paid", "--private", private, "--receipt", receiptPath, "--release-date", "2026-12-01", "--out-dir", issued}
	runOK(t, args...)
	file := filepath.Join(issued, session+".tfl")
	original := read(t, file)
	if err := license.Verify(original, publicKeyArgument(t, public), "2026-12-01"); err == nil {
		t.Fatal("a test checkout unlocked a production build using the same public key")
	}
	for _, releaseDate := range []string{"2026-12-01", "2027-12-11"} {
		if err := license.VerifySandbox(original, publicKeyArgument(t, public), releaseDate); err != nil {
			t.Fatalf("license does not cover %s: %v", releaseDate, err)
		}
	}
	if err := license.VerifySandbox(original, publicKeyArgument(t, public), "2027-12-12"); err == nil {
		t.Fatal("the license covered a release after the paid update period")
	}
	pub := publicKeyArgument(t, public)
	retagged := bytes.Replace(original, []byte("teleflow-pro-sandbox-v1."), []byte("teleflow-pro-v1."), 1)
	if err := license.Verify(retagged, pub, "2026-12-01"); err == nil {
		t.Fatal("editing the sandbox envelope unlocked a production build")
	}
	renewed := filepath.Join(issued, "sandbox-renewed.tfl")
	runOK(t, "renew", "--private", private, "--license", file, "--renewal-date", "2027-12-12", "--out", renewed)
	afterRenewal := read(t, renewed)
	if err := license.VerifySandbox(afterRenewal, pub, "2027-12-13"); err != nil {
		t.Fatalf("renewed sandbox license not accepted: %v", err)
	}
	if err := license.Verify(afterRenewal, pub, "2027-12-13"); err == nil {
		t.Fatal("renewing a sandbox license made it valid for production")
	}
	if err := run(args); !errors.Is(err, fs.ErrExist) || !bytes.Equal(original, read(t, file)) {
		t.Fatal("issuing the same purchase twice replaced the signed file or did not report a conflict")
	}
}

type checkoutSmokeTransport func(*http.Request) (*http.Response, error)

func (fn checkoutSmokeTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
