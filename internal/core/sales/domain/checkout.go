package domain

import "errors"

var ErrVerificationUnavailable = errors.New("checkout verification unavailable")

type CheckoutSession struct {
	ID                string
	LiveMode          *bool
	Status            string
	PaymentStatus     string
	Mode              string
	PaymentLink       string
	Currency          string
	AmountSubtotal    *int64
	AmountTotal       *int64
	AmountDiscount    *int64
	LineItemsHaveMore *bool
	LineItems         []LineItem
	CustomerName      string
	CustomerEmail     string
	PaymentIntent     *PaymentIntent
}

type LineItem struct {
	Quantity       int64
	Currency       string
	AmountSubtotal int64
	PriceID        string
}

type PaymentIntent struct {
	Status string
	Charge *Charge
}

type Charge struct {
	Currency       string
	Amount         *int64
	AmountCaptured *int64
	AmountRefunded *int64
	Captured       *bool
	Paid           *bool
	Disputed       *bool
}

func (s CheckoutSession) HasSingleUnit(price string) bool {
	if s.LineItemsHaveMore == nil || *s.LineItemsHaveMore || len(s.LineItems) != 1 {
		return false
	}
	item := s.LineItems[0]
	return item.Quantity == 1 && item.Currency == ProCurrency && item.AmountSubtotal == ProAmountMinor && item.PriceID == price
}

func (p *PaymentIntent) ConfirmedPayment(total int64) (bool, error) {
	if p == nil || p.Status == "" {
		return false, ErrVerificationUnavailable
	}
	if p.Status != "succeeded" {
		return false, nil
	}
	c := p.Charge
	if c == nil || c.Currency == "" || c.Amount == nil || c.AmountCaptured == nil || c.AmountRefunded == nil ||
		c.Captured == nil || c.Paid == nil || c.Disputed == nil {
		return false, ErrVerificationUnavailable
	}
	return c.Currency == ProCurrency && *c.Amount == total && *c.AmountCaptured == total && *c.AmountRefunded == 0 &&
		*c.Captured && *c.Paid && !*c.Disputed, nil
}
