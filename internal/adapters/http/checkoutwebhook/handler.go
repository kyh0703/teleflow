package checkoutwebhook

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"teleflow/internal/adapters/receipts"
	salesapp "teleflow/internal/app/sales"
	"teleflow/internal/core/sales/domain"
	"teleflow/internal/core/sales/ports"
)

const (
	maxWebhookBody     = 256 << 10
	signatureTolerance = 5 * time.Minute
)

type Config struct {
	Live          bool
	PaymentLinkID string
	PriceID       string
	WebhookSecret string
	APIKey        string
	Transport     http.RoundTripper
	ReceiptsDir   string
	Now           func() time.Time
}

type webhook struct {
	live          bool
	paymentLinkID string
	priceID       string
	secret        []byte
	now           func() time.Time
	storePath     string
	apiKey        string
	transport     http.RoundTripper
}

func New(cfg Config) (http.Handler, error) {
	mode, secretEnv, apiKeyEnv := "test", "STRIPE_WEBHOOK_SECRET", "STRIPE_API_KEY"
	if cfg.Live {
		mode, secretEnv, apiKeyEnv = "live", "STRIPE_LIVE_WEBHOOK_SECRET", "STRIPE_LIVE_API_KEY"
	}
	if !domain.StripeToken(cfg.WebhookSecret, "whsec_") {
		return nil, errors.New(secretEnv + " must be a webhook signing secret (whsec_)")
	}
	restrictedPrefix, secretPrefix := "rk_"+mode+"_", "sk_"+mode+"_"
	if !domain.StripeToken(cfg.APIKey, restrictedPrefix) && !domain.StripeToken(cfg.APIKey, secretPrefix) {
		return nil, errors.New(apiKeyEnv + " must be a " + mode + " restricted or secret key (" + restrictedPrefix + " or " + secretPrefix + ")")
	}
	if !domain.StripeID(cfg.PaymentLinkID, "plink_") || !domain.StripeID(cfg.PriceID, "price_") {
		return nil, errors.New("valid --payment-link-id and --price-id are required")
	}
	if cfg.ReceiptsDir == "" {
		return nil, errors.New("receipts directory must be an existing private directory")
	}
	probe, err := receipts.Open(cfg.ReceiptsDir)
	if err != nil {
		return nil, err
	}
	if err := probe.Close(); err != nil {
		return nil, err
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	h := webhook{
		live: cfg.Live, paymentLinkID: cfg.PaymentLinkID, priceID: cfg.PriceID,
		secret: []byte(cfg.WebhookSecret), now: cfg.Now, storePath: cfg.ReceiptsDir, apiKey: cfg.APIKey, transport: cfg.Transport,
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
	var event struct {
		Type     string `json:"type"`
		LiveMode *bool  `json:"livemode"`
		Created  int64  `json:"created"`
		Data     struct {
			Object json.RawMessage `json:"object"`
		} `json:"data"`
	}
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
	var snapshot struct {
		ID            string `json:"id"`
		LiveMode      *bool  `json:"livemode"`
		Status        string `json:"status"`
		PaymentStatus string `json:"payment_status"`
	}
	date := time.Unix(event.Created, 0).UTC().Format(time.DateOnly)
	if err := json.Unmarshal(event.Data.Object, &snapshot); err != nil || !domain.StripeSessionID(snapshot.ID, h.live) ||
		snapshot.LiveMode == nil || *snapshot.LiveMode != h.live || snapshot.Status == "" || snapshot.PaymentStatus == "" ||
		event.Created <= 0 || !domain.ValidPurchaseDate(date) {
		http.Error(w, "invalid webhook", http.StatusBadRequest)
		return
	}
	if snapshot.Status != "complete" || snapshot.PaymentStatus != "paid" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	store, err := openStore(h.storePath)
	if err != nil {
		http.Error(w, "receipt store unavailable", http.StatusServiceUnavailable)
		return
	}
	defer store.Close()
	service := salesapp.New(salesapp.Config{
		Live: h.live, PaymentLinkID: h.paymentLinkID, PriceID: h.priceID, Now: h.now,
	}, store, newGateway(h.apiKey, h.transport))
	_, err = service.ProcessCompleted(r.Context(), snapshot.ID, date)
	switch {
	case errors.Is(err, salesapp.ErrVerification):
		http.Error(w, "checkout verification unavailable", http.StatusBadGateway)
	case errors.Is(err, salesapp.ErrReceiptStore) || errors.Is(err, ports.ErrStoreUnavailable):
		http.Error(w, "receipt store unavailable", http.StatusServiceUnavailable)
	case err != nil:
		http.Error(w, "checkout verification unavailable", http.StatusBadGateway)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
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
