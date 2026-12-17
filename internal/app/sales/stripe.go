package sales

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"
	"unicode/utf8"
)

const (
	stripeCheckoutEndpoint = "https://api.stripe.com/v1/checkout/sessions/"
	maxStripeBody          = 512 << 10
)

var errCheckoutVerification = errors.New("checkout verification unavailable")

type stripeClient struct {
	http          *http.Client
	authorization string
}

type stripeSession struct {
	ID             string `json:"id"`
	LiveMode       *bool  `json:"livemode"`
	Status         string `json:"status"`
	PaymentStatus  string `json:"payment_status"`
	Mode           string `json:"mode"`
	PaymentLink    string `json:"payment_link"`
	Currency       string `json:"currency"`
	AmountSubtotal *int64 `json:"amount_subtotal"`
	AmountTotal    *int64 `json:"amount_total"`
	TotalDetails   struct {
		AmountDiscount *int64 `json:"amount_discount"`
	} `json:"total_details"`
	CustomerDetails struct {
		Name  string `json:"name"`
		Email string `json:"email"`
	} `json:"customer_details"`
	LineItems struct {
		HasMore *bool `json:"has_more"`
		Data    []struct {
			Quantity       int64  `json:"quantity"`
			Currency       string `json:"currency"`
			AmountSubtotal int64  `json:"amount_subtotal"`
			Price          struct {
				ID string `json:"id"`
			} `json:"price"`
		} `json:"data"`
	} `json:"line_items"`
	paymentIntent *stripePaymentIntent
}

type stripePaymentIntent struct {
	Status       string        `json:"status"`
	LatestCharge *stripeCharge `json:"latest_charge"`
}

type stripeCharge struct {
	Currency       string `json:"currency"`
	Amount         *int64 `json:"amount"`
	AmountCaptured *int64 `json:"amount_captured"`
	AmountRefunded *int64 `json:"amount_refunded"`
	Captured       *bool  `json:"captured"`
	Paid           *bool  `json:"paid"`
	Disputed       *bool  `json:"disputed"`
}

func newStripeClient(apiKey string, transport http.RoundTripper) stripeClient {
	if transport == nil {
		direct := http.DefaultTransport.(*http.Transport).Clone()
		direct.Proxy = nil
		transport = direct
	}
	return stripeClient{
		authorization: "Bearer " + apiKey,
		http: &http.Client{
			Transport: transport,
			Timeout:   5 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

func (c stripeClient) retrieve(ctx context.Context, id string, live bool) (stripeSession, error) {
	url := stripeCheckoutEndpoint + id + "?expand%5B%5D=line_items"
	if live {
		url += "&expand%5B%5D=payment_intent.latest_charge"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return stripeSession{}, errCheckoutVerification
	}
	req.Header.Set("Authorization", c.authorization)
	resp, err := c.http.Do(req)
	if err != nil {
		return stripeSession{}, errCheckoutVerification
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return stripeSession{}, errCheckoutVerification
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxStripeBody+1))
	if err != nil || len(body) > maxStripeBody || !utf8.Valid(body) {
		return stripeSession{}, errCheckoutVerification
	}
	var session stripeSession
	if live {
		response := struct {
			*stripeSession
			PaymentIntent *stripePaymentIntent `json:"payment_intent"`
		}{stripeSession: &session}
		err = json.Unmarshal(body, &response)
		session.paymentIntent = response.PaymentIntent
	} else {
		err = json.Unmarshal(body, &session)
	}
	if err != nil || session.ID != id || session.LiveMode == nil || *session.LiveMode != live ||
		session.Status == "" || session.PaymentStatus == "" || session.Mode == "" {
		return stripeSession{}, errCheckoutVerification
	}
	return session, nil
}

func (s *stripeSession) hasSingleUnit(price string) bool {
	if *s.LineItems.HasMore || len(s.LineItems.Data) != 1 {
		return false
	}
	item := s.LineItems.Data[0]
	return item.Quantity == 1 && item.Currency == proCurrency && item.AmountSubtotal == proAmountMinor && item.Price.ID == price
}

func (p *stripePaymentIntent) confirmedPayment(total int64) (bool, error) {
	if p == nil || p.Status == "" {
		return false, errCheckoutVerification
	}
	if p.Status != "succeeded" {
		return false, nil
	}
	c := p.LatestCharge
	if c == nil || c.Currency == "" || c.Amount == nil || c.AmountCaptured == nil || c.AmountRefunded == nil ||
		c.Captured == nil || c.Paid == nil || c.Disputed == nil {
		return false, errCheckoutVerification
	}
	return c.Currency == proCurrency && *c.Amount == total && *c.AmountCaptured == total && *c.AmountRefunded == 0 &&
		*c.Captured && *c.Paid && !*c.Disputed, nil
}
