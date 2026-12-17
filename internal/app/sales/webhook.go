package sales

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	maxWebhookBody     = 256 << 10
	signatureTolerance = 5 * time.Minute
)

type WebhookConfig struct {
	Live          bool
	ReceiptsDir   string
	PaymentLinkID string
	PriceID       string
	WebhookSecret string
	APIKey        string
	Transport     http.RoundTripper
	Now           func() time.Time
}

type webhook struct {
	live          bool
	receiptsDir   string
	paymentLinkID string
	priceID       string
	secret        []byte
	now           func() time.Time
	stripe        stripeClient
}

type checkoutEvent struct {
	Type     string `json:"type"`
	LiveMode *bool  `json:"livemode"`
	Created  int64  `json:"created"`
	Data     struct {
		Object json.RawMessage `json:"object"`
	} `json:"data"`
}

type checkoutSnapshot struct {
	ID            string `json:"id"`
	LiveMode      *bool  `json:"livemode"`
	Status        string `json:"status"`
	PaymentStatus string `json:"payment_status"`
}

func NewWebhook(cfg WebhookConfig) (http.Handler, error) {
	mode, secretEnv, apiKeyEnv := "test", "STRIPE_WEBHOOK_SECRET", "STRIPE_API_KEY"
	if cfg.Live {
		mode, secretEnv, apiKeyEnv = "live", "STRIPE_LIVE_WEBHOOK_SECRET", "STRIPE_LIVE_API_KEY"
	}
	if !stripeToken(cfg.WebhookSecret, "whsec_") {
		return nil, fmt.Errorf("%s must be a webhook signing secret (whsec_)", secretEnv)
	}
	restrictedPrefix, secretPrefix := "rk_"+mode+"_", "sk_"+mode+"_"
	if !stripeToken(cfg.APIKey, restrictedPrefix) && !stripeToken(cfg.APIKey, secretPrefix) {
		return nil, fmt.Errorf("%s must be a %s restricted or secret key (%s or %s)", apiKeyEnv, mode, restrictedPrefix, secretPrefix)
	}
	if !stripeID(cfg.PaymentLinkID, "plink_") || !stripeID(cfg.PriceID, "price_") {
		return nil, errors.New("valid --payment-link-id and --price-id are required")
	}
	if cfg.ReceiptsDir == "" {
		return nil, errReceiptDirectory
	}
	dir, err := filepath.Abs(cfg.ReceiptsDir)
	if err != nil {
		return nil, errReceiptDirectory
	}
	root, err := openReceipts(dir)
	if err != nil {
		return nil, err
	}
	if err := root.Close(); err != nil {
		return nil, errReceiptDirectory
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	h := webhook{
		live: cfg.Live, receiptsDir: dir, paymentLinkID: cfg.PaymentLinkID, priceID: cfg.PriceID,
		secret: []byte(cfg.WebhookSecret), now: cfg.Now, stripe: newStripeClient(cfg.APIKey, cfg.Transport),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /webhook/stripe", h.serve)
	return mux, nil
}

func (h webhook) serve(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWebhookBody))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			http.Error(w, "request body too large", http.StatusRequestEntityTooLarge)
			return
		}
		http.Error(w, "invalid webhook", http.StatusBadRequest)
		return
	}
	if !validSignature(body, r.Header.Values("Stripe-Signature"), h.secret, h.now()) || !utf8.Valid(body) {
		http.Error(w, "invalid webhook", http.StatusBadRequest)
		return
	}

	var event checkoutEvent
	if err := json.Unmarshal(body, &event); err != nil || event.Type == "" || event.LiveMode == nil || *event.LiveMode != h.live {
		http.Error(w, "invalid webhook", http.StatusBadRequest)
		return
	}
	switch event.Type {
	case "checkout.session.completed", "checkout.session.async_payment_succeeded":
	default:
		w.WriteHeader(http.StatusNoContent)
		return
	}
	var snapshot checkoutSnapshot
	date := time.Unix(event.Created, 0).UTC().Format(time.DateOnly)
	if err := json.Unmarshal(event.Data.Object, &snapshot); err != nil || !stripeSessionID(snapshot.ID, h.live) ||
		snapshot.LiveMode == nil || *snapshot.LiveMode != h.live || snapshot.Status == "" || snapshot.PaymentStatus == "" ||
		event.Created <= 0 || !validPurchaseDate(date) {
		http.Error(w, "invalid webhook", http.StatusBadRequest)
		return
	}
	if snapshot.Status != "complete" || snapshot.PaymentStatus != "paid" {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	root, err := openReceipts(h.receiptsDir)
	if err != nil {
		http.Error(w, "receipt store unavailable", http.StatusServiceUnavailable)
		return
	}
	defer root.Close()
	found, err := existingReceipt(root, snapshot.ID, h.paymentLinkID, h.priceID)
	if err != nil {
		http.Error(w, "receipt store unavailable", http.StatusServiceUnavailable)
		return
	}
	if found {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	session, err := h.stripe.retrieve(r.Context(), snapshot.ID, h.live)
	if err != nil {
		http.Error(w, "checkout verification unavailable", http.StatusBadGateway)
		return
	}
	if session.Status != "complete" || session.PaymentStatus != "paid" || session.Mode != "payment" || session.PaymentLink != h.paymentLinkID {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if session.Currency == "" || session.AmountSubtotal == nil || session.AmountTotal == nil ||
		session.TotalDetails.AmountDiscount == nil || session.LineItems.HasMore == nil {
		http.Error(w, "checkout verification unavailable", http.StatusBadGateway)
		return
	}
	if session.Currency != proCurrency || *session.AmountSubtotal != proAmountMinor || *session.AmountTotal < proAmountMinor ||
		*session.TotalDetails.AmountDiscount != 0 || !session.hasSingleUnit(h.priceID) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if h.live {
		paid, err := session.paymentIntent.confirmedPayment(*session.AmountTotal)
		if err != nil {
			http.Error(w, "checkout verification unavailable", http.StatusBadGateway)
			return
		}
		if !paid {
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}
	receipt := Receipt{
		SessionID: snapshot.ID, PurchaseDate: date, PaymentLinkID: h.paymentLinkID, PriceID: h.priceID,
		BuyerName: strings.TrimSpace(session.CustomerDetails.Name), BuyerEmail: normalizeEmail(session.CustomerDetails.Email),
		AmountMinor: *session.AmountSubtotal, Currency: session.Currency,
	}
	if err := receipt.Validate(); err != nil {
		http.Error(w, "checkout verification unavailable", http.StatusBadGateway)
		return
	}
	if err := saveReceipt(root, receipt); err != nil {
		http.Error(w, "receipt store unavailable", http.StatusServiceUnavailable)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func validSignature(body []byte, headers []string, secret []byte, now time.Time) bool {
	var timestamp string
	for _, header := range headers {
		for field := range strings.SplitSeq(header, ",") {
			key, value, _ := strings.Cut(strings.TrimSpace(field), "=")
			if key == "t" {
				if timestamp != "" || value == "" {
					return false
				}
				timestamp = value
			}
		}
	}
	seconds, err := strconv.ParseInt(timestamp, 10, 64)
	if err != nil || seconds <= 0 {
		return false
	}
	age := now.Sub(time.Unix(seconds, 0))
	if age > signatureTolerance || age < -signatureTolerance {
		return false
	}

	mac := hmac.New(sha256.New, secret)
	io.WriteString(mac, timestamp+".")
	mac.Write(body)
	var digest [sha256.Size]byte
	expected := mac.Sum(digest[:0])
	for _, header := range headers {
		for field := range strings.SplitSeq(header, ",") {
			key, value, _ := strings.Cut(strings.TrimSpace(field), "=")
			if key != "v1" || len(value) != hex.EncodedLen(sha256.Size) {
				continue
			}
			var candidate [sha256.Size]byte
			if _, err := hex.Decode(candidate[:], []byte(value)); err == nil && hmac.Equal(candidate[:], expected) {
				return true
			}
		}
	}
	return false
}
