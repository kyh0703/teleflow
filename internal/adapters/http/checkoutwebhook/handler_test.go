package checkoutwebhook_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"teleflow/internal/adapters/http/checkoutwebhook"
	"teleflow/internal/core/sales/domain"
)

const (
	secret = "whsec_fixture"
	key    = "rk_test_fixture"
	paid   = `{"id":"cs_test_checkoutFixture","object":"checkout.session","livemode":false,"status":"complete","payment_status":"paid","mode":"payment","payment_link":"plink_pro","currency":"usd","amount_subtotal":29900,"amount_total":30500,"total_details":{"amount_discount":0,"amount_tax":600},"line_items":{"has_more":false,"data":[{"quantity":1,"price":{"id":"price_pro"},"currency":"usd","amount_subtotal":29900}]},"customer_details":{"name":"  Ada Lovelace  ","email":" Ada@Example.com "},"payment_intent":"pi_testFixture"}`
	id     = "cs_test_checkoutFixture"
)

var now = time.Date(2026, 12, 12, 0, 2, 0, 0, time.UTC)

func checkout(kind, live, status string, created int64) string {
	return fmt.Sprintf(`{"type":%q,"livemode":%s,"created":%d,"data":{"object":{"id":%q,"object":"checkout.session","livemode":%s,"status":"complete","payment_status":%q,"customer_details":{"name":"Not Canonical","email":"wrong@example.com"}}}}`, kind, live, created, id, live, status)
}

func completed() string {
	return checkout("checkout.session.completed", "false", "paid", now.Add(-10*time.Minute).Unix())
}

func notify(h http.Handler, body string, at time.Time, signingKey string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, signedRequest(body, at, signingKey))
	return w
}

func signedRequest(body string, at time.Time, signingKey string) *http.Request {
	timestamp := fmt.Sprint(at.Unix())
	mac := hmac.New(sha256.New, []byte(signingKey))
	fmt.Fprint(mac, timestamp, ".", body)
	r := httptest.NewRequest(http.MethodPost, "/webhook/stripe", strings.NewReader(body))
	r.Header.Set("Stripe-Signature", fmt.Sprintf("v1=%064d,t=%s,v0=ignored,v1=%x", 0, timestamp, mac.Sum(nil)))
	return r
}

type transport func(*http.Request) (*http.Response, error)

func (rt transport) RoundTrip(r *http.Request) (*http.Response, error) { return rt(r) }

func handler(t *testing.T, dir string, rt transport) http.Handler {
	t.Helper()
	h, err := checkoutwebhook.New(checkoutwebhook.Config{
		ReceiptsDir: dir, PaymentLinkID: "plink_pro", PriceID: "price_pro", WebhookSecret: secret, APIKey: key,
		Transport: rt, Now: func() time.Time { return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func stripeResponse(t *testing.T, body string, status int) transport {
	t.Helper()
	return stripeResponseFor(t, body, status, id, key, []string{"line_items"})
}

func stripeResponseFor(t *testing.T, body string, status int, sessionID, apiKey string, expansions []string) transport {
	t.Helper()
	return func(r *http.Request) (*http.Response, error) {
		gotExpansions := r.URL.Query()["expand[]"]
		slices.Sort(gotExpansions)
		if r.Method != http.MethodGet || r.URL.Scheme != "https" || r.URL.Host != "api.stripe.com" || r.URL.Path != "/v1/checkout/sessions/"+sessionID ||
			!slices.Equal(gotExpansions, expansions) || r.Header.Get("Authorization") != "Bearer "+apiKey {
			t.Errorf("unexpected Stripe request: %s %s", r.Method, r.URL)
			return nil, errors.New("unexpected Stripe request")
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	}
}

func noStripeRequest(t *testing.T) transport {
	t.Helper()
	return func(*http.Request) (*http.Response, error) {
		t.Error("unexpected Stripe request")
		return nil, errors.New("unexpected Stripe request")
	}
}

func TestWebhookPersistsCanonicalReceiptAndKeepsItAcrossRestart(t *testing.T) {
	dir := privateDir(t)
	path := filepath.Join(dir, id+".json")
	initial := handler(t, dir, stripeResponse(t, paid, http.StatusOK))
	if w := notify(initial, completed(), now, secret); w.Code != http.StatusNoContent {
		t.Fatalf("initial webhook got %d: %s", w.Code, w.Body)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	got, err := domain.DecodeReceipt(bytes.NewReader(before))
	if err != nil {
		t.Fatal(err)
	}
	want := domain.Receipt{SessionID: id, BuyerName: "Ada Lovelace", BuyerEmail: "Ada@example.com", PurchaseDate: "2026-12-11", PaymentLinkID: "plink_pro", PriceID: "price_pro", AmountMinor: 29900, Currency: "usd"}
	if got != want || got.IsLive() {
		t.Fatalf("receipt = %+v; want %+v with test role", got, want)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("receipt is not private: %v", info.Mode())
	}

	restarted := handler(t, dir, noStripeRequest(t))
	async := checkout("checkout.session.async_payment_succeeded", "false", "paid", now.Unix())
	if w := notify(restarted, async, now, secret); w.Code != http.StatusNoContent {
		t.Fatalf("duplicate webhook got %d: %s", w.Code, w.Body)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, after) {
		t.Fatal("duplicate event replaced the original receipt")
	}
}

func TestAsyncPaymentUsesPaidNotificationDate(t *testing.T) {
	dir := privateDir(t)
	h := handler(t, dir, stripeResponse(t, paid, http.StatusOK))
	unpaid := checkout("checkout.session.completed", "false", "unpaid", now.Add(-10*time.Minute).Unix())
	if w := notify(h, unpaid, now, secret); w.Code != http.StatusNoContent {
		t.Fatalf("unpaid completion got %d: %s", w.Code, w.Body)
	}
	assertEmptyDir(t, dir)
	succeeded := checkout("checkout.session.async_payment_succeeded", "false", "paid", now.Unix())
	if w := notify(h, succeeded, now, secret); w.Code != http.StatusNoContent {
		t.Fatalf("paid notification got %d: %s", w.Code, w.Body)
	}
	file, err := os.Open(filepath.Join(dir, id+".json"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	got, err := domain.DecodeReceipt(file)
	if err != nil {
		t.Fatal(err)
	}
	if got.PurchaseDate != "2026-12-12" {
		t.Fatalf("purchase date = %q; want paid notification date", got.PurchaseDate)
	}
}

func TestWebhookGuardsReceiptCreation(t *testing.T) {
	const noUpstream = ""
	tests := []struct {
		name       string
		body       string
		at         time.Time
		signingKey string
		stripe     string
		want       int
	}{
		{"wrong price", completed(), now, secret, strings.ReplaceAll(paid, "price_pro", "price_other"), http.StatusNoContent},
		{"wrong link", completed(), now, secret, strings.ReplaceAll(paid, "plink_pro", "plink_other"), http.StatusNoContent},
		{"wrong subtotal", completed(), now, secret, strings.ReplaceAll(paid, "29900", "29000"), http.StatusNoContent},
		{"discounted payment", completed(), now, secret, strings.Replace(paid, `"amount_discount":0`, `"amount_discount":50`, 1), http.StatusNoContent},
		{"insufficient total", completed(), now, secret, strings.Replace(paid, `"amount_total":30500`, `"amount_total":29000`, 1), http.StatusNoContent},
		{"missing total", completed(), now, secret, strings.Replace(paid, `"amount_total":30500,`, "", 1), http.StatusBadGateway},
		{"wrong currency", completed(), now, secret, strings.ReplaceAll(paid, "usd", "eur"), http.StatusNoContent},
		{"wrong mode", completed(), now, secret, strings.Replace(paid, `"mode":"payment"`, `"mode":"subscription"`, 1), http.StatusNoContent},
		{"multiple units", completed(), now, secret, strings.ReplaceAll(paid, `"quantity":1`, `"quantity":2`), http.StatusNoContent},
		{"more line items", completed(), now, secret, strings.ReplaceAll(paid, `"has_more":false`, `"has_more":true`), http.StatusNoContent},
		{"canonical unpaid", completed(), now, secret, strings.ReplaceAll(paid, `"payment_status":"paid"`, `"payment_status":"unpaid"`), http.StatusNoContent},
		{"completed before payment", checkout("checkout.session.completed", "false", "unpaid", now.Unix()), now, secret, noUpstream, http.StatusNoContent},
		{"unsupported event", `{"type":"charge.succeeded","livemode":false}`, now, secret, noUpstream, http.StatusNoContent},
		{"forged signature", completed(), now, "different", noUpstream, http.StatusBadRequest},
		{"stale signature", completed(), now.Add(-301 * time.Second), secret, noUpstream, http.StatusBadRequest},
		{"future signature", completed(), now.Add(301 * time.Second), secret, noUpstream, http.StatusBadRequest},
		{"live event", checkout("checkout.session.completed", "true", "paid", now.Unix()), now, secret, noUpstream, http.StatusBadRequest},
		{"test event missing snapshot flag", strings.Replace(completed(), `"livemode":false,"status"`, `"status"`, 1), now, secret, noUpstream, http.StatusBadRequest},
		{"test event live snapshot flag", strings.Replace(completed(), `"livemode":false,"status"`, `"livemode":true,"status"`, 1), now, secret, noUpstream, http.StatusBadRequest},
		{"test event live session ID", strings.Replace(completed(), id, liveID, 1), now, secret, noUpstream, http.StatusBadRequest},
		{"live canonical", completed(), now, secret, strings.ReplaceAll(paid, `"livemode":false`, `"livemode":true`), http.StatusBadGateway},
		{"canonical is missing mode flag", completed(), now, secret, strings.ReplaceAll(paid, `"livemode":false,`, ``), http.StatusBadGateway},
		{"canonical lacks buyer", completed(), now, secret, strings.ReplaceAll(paid, `"email":" Ada@Example.com "`, `"email":null`), http.StatusBadGateway},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			dir := privateDir(t)
			rt := noStripeRequest(t)
			if tc.stripe != noUpstream {
				rt = stripeResponse(t, tc.stripe, http.StatusOK)
			}
			w := notify(handler(t, dir, rt), tc.body, tc.at, tc.signingKey)
			if w.Code != tc.want {
				t.Errorf("webhook got %d: %s; want %d", w.Code, w.Body, tc.want)
			}
			if strings.Contains(w.Body.String(), "Ada") || strings.Contains(w.Body.String(), id) {
				t.Error("webhook response disclosed receipt data")
			}
			assertEmptyDir(t, dir)
		})
	}
}

func TestWebhookRetriesUpstreamFailureWithoutRedirecting(t *testing.T) {
	for _, status := range []int{http.StatusTemporaryRedirect, http.StatusServiceUnavailable} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			dir := privateDir(t)
			calls := 0
			h := handler(t, dir, func(r *http.Request) (*http.Response, error) {
				calls++
				if r.URL.Host != "api.stripe.com" {
					t.Error("followed an upstream redirect")
					return nil, errors.New("redirect")
				}
				if calls == 1 {
					resp, err := stripeResponse(t, `{"error":"Ada@example.com"}`, status)(r)
					if err != nil {
						return nil, err
					}
					resp.Header.Set("Location", "https://unrelated.invalid/")
					return resp, nil
				}
				return stripeResponse(t, paid, http.StatusOK)(r)
			})
			w := notify(h, completed(), now, secret)
			if w.Code != http.StatusBadGateway || strings.Contains(w.Body.String(), "Ada") {
				t.Fatalf("temporary upstream failure got %d: %s", w.Code, w.Body)
			}
			assertEmptyDir(t, dir)
			if w := notify(h, completed(), now, secret); w.Code != http.StatusNoContent {
				t.Fatalf("redelivery got %d: %s", w.Code, w.Body)
			}
			if _, err := os.Stat(filepath.Join(dir, id+".json")); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestWebhookCancelsStripeRequestWhenDeliveryIsCanceled(t *testing.T) {
	dir := privateDir(t)
	started := make(chan struct{})
	stripeDone := make(chan error, 1)
	h := handler(t, dir, func(r *http.Request) (*http.Response, error) {
		close(started)
		<-r.Context().Done()
		err := r.Context().Err()
		stripeDone <- err
		return nil, err
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := signedRequest(completed(), now, secret).WithContext(ctx)
	w := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		h.ServeHTTP(w, r)
		close(done)
	}()
	select {
	case <-started:
	case <-done:
		t.Fatalf("webhook returned before retrieving Checkout: %d", w.Code)
	}
	cancel()
	<-done
	if err := <-stripeDone; !errors.Is(err, context.Canceled) || w.Code != http.StatusBadGateway {
		t.Fatalf("canceled retrieval returned %v and HTTP %d", err, w.Code)
	}
	assertEmptyDir(t, dir)
}

func TestConcurrentWebhookDeliveriesKeepOneReceipt(t *testing.T) {
	dir := privateDir(t)
	const deliveries = 8
	entered := make(chan struct{}, deliveries)
	release := make(chan struct{})
	var released bool
	defer func() {
		if !released {
			close(release)
		}
	}()
	rt := stripeResponse(t, paid, http.StatusOK)
	h := handler(t, dir, func(r *http.Request) (*http.Response, error) {
		entered <- struct{}{}
		<-release
		return rt(r)
	})
	results := make(chan int, deliveries)
	for range deliveries {
		go func() { results <- notify(h, completed(), now, secret).Code }()
	}
	for range deliveries {
		select {
		case <-entered:
		case code := <-results:
			t.Fatalf("delivery did not reach Stripe: %d", code)
		}
	}
	close(release)
	released = true
	for range deliveries {
		if code := <-results; code != http.StatusNoContent {
			t.Errorf("concurrent delivery got %d", code)
		}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != id+".json" {
		t.Fatalf("receipt directory entries = %v", entries)
	}
}

func TestWebhookDoesNotOverwriteInvalidReceipt(t *testing.T) {
	dir := privateDir(t)
	path := filepath.Join(dir, id+".json")
	if err := os.WriteFile(path, []byte("not a receipt"), 0o600); err != nil {
		t.Fatal(err)
	}
	h := handler(t, dir, noStripeRequest(t))
	if w := notify(h, completed(), now, secret); w.Code != http.StatusServiceUnavailable {
		t.Fatalf("invalid existing receipt got %d: %s", w.Code, w.Body)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "not a receipt" {
		t.Fatal("webhook changed the existing file")
	}
}

func TestWebhookRetriesWhenReceiptDirectoryStopsBeingPrivate(t *testing.T) {
	dir := privateDir(t)
	h := handler(t, dir, stripeResponse(t, paid, http.StatusOK))
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if w := notify(h, completed(), now, secret); w.Code != http.StatusServiceUnavailable {
		t.Fatalf("non-private store got %d: %s", w.Code, w.Body)
	}
	assertEmptyDir(t, dir)
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if w := notify(h, completed(), now, secret); w.Code != http.StatusNoContent {
		t.Fatalf("redelivery got %d: %s", w.Code, w.Body)
	}
	if _, err := os.Stat(filepath.Join(dir, id+".json")); err != nil {
		t.Fatal(err)
	}
}

func TestWebhookRejectsOversizeRequest(t *testing.T) {
	dir := privateDir(t)
	oversize := completed() + strings.Repeat(" ", 256<<10)
	if w := notify(handler(t, dir, noStripeRequest(t)), oversize, now, secret); w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversize request got %d: %s", w.Code, w.Body)
	}
	assertEmptyDir(t, dir)
}

func TestWebhookRejectsAPIKeyOutsideSelectedMode(t *testing.T) {
	for _, tc := range []struct {
		name string
		key  string
		live bool
	}{
		{"live secret in default mode", "sk_live_fixture", false},
		{"live restricted key in default mode", liveKey, false},
		{"test secret in live mode", "sk_test_fixture", true},
		{"test restricted key in live mode", key, true},
		{"publishable key in live mode", "pk_live_fixture", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := checkoutwebhook.New(checkoutwebhook.Config{
				ReceiptsDir: privateDir(t), PaymentLinkID: "plink_pro", PriceID: "price_pro", WebhookSecret: secret, APIKey: tc.key, Live: tc.live,
			})
			if err == nil || strings.Contains(err.Error(), tc.key) {
				t.Fatalf("invalid API key was accepted or disclosed")
			}
		})
	}
}

func privateDir(t *testing.T) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "receipts")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	return dir
}

func assertEmptyDir(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("unexpected receipt directory entries: %v", entries)
	}
}
