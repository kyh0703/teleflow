package main

import (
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
	"slices"
	"strings"
	"testing"
	"time"

	"teleflow/internal/adapters/http/checkoutwebhook"
	"teleflow/internal/core/license"
)

func TestLiveCheckoutToProductionLicense(t *testing.T) {
	const (
		secret  = "whsec_live_integration_fixture_only"
		apiKey  = "rk_live_integration_fixture_only"
		session = "cs_live_TeleFlowCheckoutFixture"
		link    = "plink_TeleFlowCheckoutFixture"
		price   = "price_TeleFlowCheckoutFixture"
	)
	root := t.TempDir()
	receipts, issued := filepath.Join(root, "receipts"), filepath.Join(root, "issued")
	for _, dir := range []string{receipts, issued} {
		if err := os.Mkdir(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Date(2026, 12, 12, 9, 10, 0, 0, time.UTC)
	handler, err := checkoutwebhook.New(checkoutwebhook.Config{
		Live: true, ReceiptsDir: receipts, PaymentLinkID: link, PriceID: price, WebhookSecret: secret, APIKey: apiKey,
		Now: func() time.Time { return now },
		Transport: checkoutSmokeTransport(func(r *http.Request) (*http.Response, error) {
			expanded := r.URL.Query()["expand[]"]
			if r.Method != http.MethodGet || r.URL.Scheme != "https" || r.URL.Host != "api.stripe.com" ||
				r.URL.Path != "/v1/checkout/sessions/"+session || r.Header.Get("Authorization") != "Bearer "+apiKey ||
				!slices.Contains(expanded, "line_items") || !slices.Contains(expanded, "payment_intent.latest_charge") {
				return nil, errors.New("unexpected Stripe API request")
			}
			body := fmt.Sprintf(`{"object":"checkout.session","id":%q,"livemode":true,"status":"complete","payment_status":"paid","mode":"payment","payment_link":%q,"currency":"usd","amount_subtotal":29900,"amount_total":32400,"total_details":{"amount_discount":0},"line_items":{"has_more":false,"data":[{"quantity":1,"currency":"usd","amount_subtotal":29900,"price":{"id":%q}}]},"payment_intent":{"status":"succeeded","latest_charge":{"currency":"usd","amount":32400,"amount_captured":32400,"amount_refunded":0,"paid":true,"captured":true,"disputed":false}},"customer_details":{"name":"Pilot Operator","email":"pilot@example.com"}}`, session, link, price)
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
		}),
	})
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	body := fmt.Sprintf(`{"id":"evt_LiveCheckoutFixture","type":"checkout.session.completed","livemode":true,"created":%d,"data":{"object":{"object":"checkout.session","id":%q,"livemode":true,"status":"complete","payment_status":"paid"}}}`, now.Unix(), session)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = fmt.Fprintf(mac, "%d.%s", now.Unix(), body)
	for range 2 {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, server.URL+"/webhook/stripe", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Stripe-Signature", fmt.Sprintf("t=%d,v1=%s", now.Unix(), hex.EncodeToString(mac.Sum(nil))))
		res, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode < 200 || res.StatusCode >= 300 {
			t.Fatalf("validated live payment got HTTP %d", res.StatusCode)
		}
	}
	entries, err := os.ReadDir(receipts)
	if err != nil || len(entries) != 1 || entries[0].Name() != session+".json" {
		t.Fatalf("same live purchase must persist exactly once: %v", err)
	}
	private, public := filepath.Join(root, "key.pem"), filepath.Join(root, "key.pub.pem")
	runOK(t, "keygen", "--private", private, "--public", public)
	args := []string{"issue-live-paid", "--private", private, "--receipt", filepath.Join(receipts, session+".json"), "--release-date", "2026-12-01", "--out-dir", issued}
	if err := run(args); err == nil {
		t.Fatal("production issuance succeeded before the operator confirmed the payment")
	}
	file := filepath.Join(issued, session+".tfl")
	if _, err := os.Stat(file); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal("unchecked payment already produced a license")
	}
	runOK(t, append(args, "--confirm-checked")...)
	pub, raw := publicKeyArgument(t, public), read(t, file)
	if err := license.Verify(raw, pub, "2026-12-01"); err != nil {
		t.Fatalf("production release denied a checked live purchase: %v", err)
	}
	if err := license.VerifySandbox(raw, pub, "2026-12-01"); err == nil {
		t.Fatal("live purchase unlocked a sandbox release")
	}
}
