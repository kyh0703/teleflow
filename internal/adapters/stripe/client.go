package stripe

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"
	"unicode/utf8"

	"teleflow/internal/core/sales/domain"
	"teleflow/internal/core/sales/ports"
)

const (
	checkoutEndpoint = "https://api.stripe.com/v1/checkout/sessions/"
	maxBody          = 512 << 10
)

type Client struct {
	http          *http.Client
	authorization string
}

func New(apiKey string, transport http.RoundTripper) *Client {
	if transport == nil {
		direct := http.DefaultTransport.(*http.Transport).Clone()
		direct.Proxy = nil
		transport = direct
	}
	return &Client{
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

func (c *Client) Retrieve(ctx context.Context, id string, live bool) (domain.CheckoutSession, error) {
	raddr := checkoutEndpoint + id + "?expand%5B%5D=line_items"
	if live {
		raddr += "&expand%5B%5D=payment_intent.latest_charge"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raddr, nil)
	if err != nil {
		return domain.CheckoutSession{}, domain.ErrVerificationUnavailable
	}
	req.Header.Set("Authorization", c.authorization)
	resp, err := c.http.Do(req)
	if err != nil {
		return domain.CheckoutSession{}, domain.ErrVerificationUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return domain.CheckoutSession{}, domain.ErrVerificationUnavailable
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody+1))
	if err != nil || len(body) > maxBody || !utf8.Valid(body) {
		return domain.CheckoutSession{}, domain.ErrVerificationUnavailable
	}
	session, err := decodeSession(body, live)
	if err != nil || session.ID != id || session.LiveMode == nil || *session.LiveMode != live ||
		session.Status == "" || session.PaymentStatus == "" || session.Mode == "" {
		return domain.CheckoutSession{}, domain.ErrVerificationUnavailable
	}
	return session, nil
}

func decodeSession(body []byte, live bool) (domain.CheckoutSession, error) {
	var raw struct {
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
		PaymentIntent json.RawMessage `json:"payment_intent"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return domain.CheckoutSession{}, err
	}
	session := domain.CheckoutSession{
		ID: raw.ID, LiveMode: raw.LiveMode, Status: raw.Status, PaymentStatus: raw.PaymentStatus, Mode: raw.Mode,
		PaymentLink: raw.PaymentLink, Currency: raw.Currency, AmountSubtotal: raw.AmountSubtotal,
		AmountTotal: raw.AmountTotal, AmountDiscount: raw.TotalDetails.AmountDiscount,
		CustomerName: raw.CustomerDetails.Name, CustomerEmail: raw.CustomerDetails.Email,
		LineItemsHaveMore: raw.LineItems.HasMore,
	}
	for _, item := range raw.LineItems.Data {
		session.LineItems = append(session.LineItems, domain.LineItem{
			Quantity: item.Quantity, Currency: item.Currency, AmountSubtotal: item.AmountSubtotal, PriceID: item.Price.ID,
		})
	}
	if live && len(raw.PaymentIntent) > 0 && string(raw.PaymentIntent) != "null" {
		var piRaw struct {
			Status       string `json:"status"`
			LatestCharge *struct {
				Currency       string `json:"currency"`
				Amount         *int64 `json:"amount"`
				AmountCaptured *int64 `json:"amount_captured"`
				AmountRefunded *int64 `json:"amount_refunded"`
				Captured       *bool  `json:"captured"`
				Paid           *bool  `json:"paid"`
				Disputed       *bool  `json:"disputed"`
			} `json:"latest_charge"`
		}
		if err := json.Unmarshal(raw.PaymentIntent, &piRaw); err != nil {
			return domain.CheckoutSession{}, err
		}
		pi := &domain.PaymentIntent{Status: piRaw.Status}
		if piRaw.LatestCharge != nil {
			ch := piRaw.LatestCharge
			pi.Charge = &domain.Charge{
				Currency: ch.Currency, Amount: ch.Amount, AmountCaptured: ch.AmountCaptured,
				AmountRefunded: ch.AmountRefunded, Captured: ch.Captured, Paid: ch.Paid, Disputed: ch.Disputed,
			}
		}
		session.PaymentIntent = pi
	}
	return session, nil
}

var _ ports.CheckoutGateway = (*Client)(nil)
