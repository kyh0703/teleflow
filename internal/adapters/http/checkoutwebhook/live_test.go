package checkoutwebhook_test

import (
	"bytes"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"teleflow/internal/adapters/http/checkoutwebhook"
	"teleflow/internal/core/sales/domain"
)

const (
	liveID     = "cs_live_checkoutFixture"
	liveKey    = "rk_live_fixture"
	liveSecret = "whsec_live_fixture"
	liveCharge = `{"id":"ch_fixture","object":"charge","livemode":true,"amount":30500,"amount_captured":30500,"amount_refunded":0,"captured":true,"currency":"usd","disputed":false,"paid":true,"refunded":false,"status":"succeeded"}`
	liveIntent = `{"id":"pi_fixture","object":"payment_intent","livemode":true,"status":"succeeded","latest_charge":` + liveCharge + `}`
	livePaid   = `{"id":"` + liveID + `","object":"checkout.session","livemode":true,"status":"complete","payment_status":"paid","mode":"payment","payment_link":"plink_liveFixture","currency":"usd","amount_subtotal":29900,"amount_total":30500,"total_details":{"amount_discount":0,"amount_tax":600},"line_items":{"has_more":false,"data":[{"quantity":1,"price":{"id":"price_liveFixture"},"currency":"usd","amount_subtotal":29900}]},"customer_details":{"name":"  Ada Lovelace  ","email":" Ada@Example.com "},"payment_intent":` + liveIntent + `}`
)

func liveHandler(t *testing.T, dir string, rt transport) http.Handler {
	t.Helper()
	h, err := checkoutwebhook.New(checkoutwebhook.Config{
		ReceiptsDir: dir, PaymentLinkID: "plink_liveFixture", PriceID: "price_liveFixture", WebhookSecret: liveSecret, APIKey: liveKey,
		Live: true, Transport: rt, Now: func() time.Time { return now },
	})
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func liveCheckout(kind, paymentStatus string) string {
	return strings.Replace(checkout(kind, "true", paymentStatus, now.Unix()), id, liveID, 1)
}

func liveStripeResponse(t *testing.T, body string) transport {
	t.Helper()
	return stripeResponseFor(t, body, http.StatusOK, liveID, liveKey, []string{"line_items", "payment_intent.latest_charge"})
}

func TestLiveWebhookPersistsCanonicalReceiptWithoutReplacingIt(t *testing.T) {
	dir := privateDir(t)
	h := liveHandler(t, dir, liveStripeResponse(t, livePaid))
	body := liveCheckout("checkout.session.completed", "paid")
	if w := notify(h, body, now, liveSecret); w.Code != http.StatusNoContent || w.Body.Len() != 0 {
		t.Fatalf("live webhook got %d: %s", w.Code, w.Body)
	}
	path := filepath.Join(dir, liveID+".json")
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	got, err := domain.DecodeReceipt(bytes.NewReader(before))
	if err != nil {
		t.Fatal(err)
	}
	want := domain.Receipt{SessionID: liveID, BuyerName: "Ada Lovelace", BuyerEmail: "Ada@example.com", PurchaseDate: "2026-12-12", PaymentLinkID: "plink_liveFixture", PriceID: "price_liveFixture", AmountMinor: 29900, Currency: "usd"}
	if got != want || !got.IsLive() {
		t.Fatalf("live receipt = %+v; want %+v with live role", got, want)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm()&0o077 != 0 {
		t.Fatalf("live receipt is not private: %v", info.Mode())
	}

	restarted := liveHandler(t, dir, noStripeRequest(t))
	duplicate := liveCheckout("checkout.session.async_payment_succeeded", "paid")
	if w := notify(restarted, duplicate, now, liveSecret); w.Code != http.StatusNoContent {
		t.Fatalf("redelivery got %d: %s", w.Code, w.Body)
	}
	after, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(before, after) {
		t.Fatal("redelivery changed the original live receipt")
	}
}

func TestLiveWebhookRejectsEventsOutsideItsMode(t *testing.T) {
	body := liveCheckout("checkout.session.completed", "paid")
	for _, tc := range []struct {
		name, body, signingKey string
	}{
		{"test signing secret", body, secret},
		{"test event flag", strings.Replace(body, `"livemode":true`, `"livemode":false`, 1), liveSecret},
		{"missing event flag", strings.Replace(body, `"livemode":true,`, "", 1), liveSecret},
		{"test snapshot flag", strings.Replace(body, `"livemode":true,"status"`, `"livemode":false,"status"`, 1), liveSecret},
		{"missing snapshot flag", strings.Replace(body, `"livemode":true,"status"`, `"status"`, 1), liveSecret},
		{"null snapshot flag", strings.Replace(body, `"livemode":true,"status"`, `"livemode":null,"status"`, 1), liveSecret},
		{"test session ID", strings.Replace(body, liveID, id, 1), liveSecret},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := privateDir(t)
			w := notify(liveHandler(t, dir, noStripeRequest(t)), tc.body, now, tc.signingKey)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("mismatched live webhook got %d: %s", w.Code, w.Body)
			}
			assertEmptyDir(t, dir)
		})
	}
}

func TestLiveWebhookDoesNotFetchUnpaidCheckout(t *testing.T) {
	dir := privateDir(t)
	w := notify(liveHandler(t, dir, noStripeRequest(t)), liveCheckout("checkout.session.completed", "unpaid"), now, liveSecret)
	if w.Code != http.StatusNoContent {
		t.Fatalf("unpaid live webhook got %d: %s", w.Code, w.Body)
	}
	assertEmptyDir(t, dir)
}

func TestLiveWebhookRequiresFinalUnrefundedCharge(t *testing.T) {
	body := liveCheckout("checkout.session.completed", "paid")
	for _, tc := range []struct {
		name, old, replacement string
		want                   int
	}{
		{"test canonical mode", `"livemode":true`, `"livemode":false`, http.StatusBadGateway},
		{"missing canonical mode", `"livemode":true,`, "", http.StatusBadGateway},
		{"wrong canonical session", liveID, id, http.StatusBadGateway},
		{"unpaid canonical session", `"payment_status":"paid"`, `"payment_status":"unpaid"`, http.StatusNoContent},
		{"partial refund", `"amount_refunded":0`, `"amount_refunded":500`, http.StatusNoContent},
		{"disputed", `"disputed":false`, `"disputed":true`, http.StatusNoContent},
		{"processing intent without a charge", liveIntent, `{"status":"processing","latest_charge":null}`, http.StatusNoContent},
		{"uncaptured", `"captured":true`, `"captured":false`, http.StatusNoContent},
		{"charge unpaid", `"paid":true`, `"paid":false`, http.StatusNoContent},
		{"charged amount not session total", `"amount":30500`, `"amount":29900`, http.StatusNoContent},
		{"partial capture", `"amount_captured":30500`, `"amount_captured":29900`, http.StatusNoContent},
		{"wrong charge currency", `"currency":"usd","disputed"`, `"currency":"eur","disputed"`, http.StatusNoContent},
		{"missing intent", `,"payment_intent":` + liveIntent, "", http.StatusBadGateway},
		{"unexpanded intent", liveIntent, `"pi_fixture"`, http.StatusBadGateway},
		{"missing intent status", `"status":"succeeded","latest_charge"`, `"latest_charge"`, http.StatusBadGateway},
		{"missing charge", liveCharge, "null", http.StatusBadGateway},
		{"unexpanded charge", liveCharge, `"ch_fixture"`, http.StatusBadGateway},
		{"missing dispute status", `"disputed":false,`, "", http.StatusBadGateway},
		{"missing refund amount", `"amount_refunded":0,`, "", http.StatusBadGateway},
		{"missing captured amount", `"amount_captured":30500,`, "", http.StatusBadGateway},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := privateDir(t)
			canonical := strings.Replace(livePaid, tc.old, tc.replacement, 1)
			w := notify(liveHandler(t, dir, liveStripeResponse(t, canonical)), body, now, liveSecret)
			if w.Code != tc.want {
				t.Fatalf("live webhook got %d: %s; want %d", w.Code, w.Body, tc.want)
			}
			assertEmptyDir(t, dir)
		})
	}
}
