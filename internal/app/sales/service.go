package sales

import (
	"context"
	"errors"
	"strings"
	"time"

	"teleflow/internal/core/sales/domain"
	"teleflow/internal/core/sales/ports"
)

var (
	ErrVerification = errors.New("checkout verification unavailable")
	ErrReceiptStore = errors.New("receipt store unavailable")
)

type Outcome int

const (
	OutcomeIgnored Outcome = iota
	OutcomeReceipt
)

type Config struct {
	Live          bool
	PaymentLinkID string
	PriceID       string
	Now           func() time.Time
}

type Service struct {
	cfg    Config
	store  ports.ReceiptStore
	stripe ports.CheckoutGateway
}

func New(cfg Config, store ports.ReceiptStore, stripe ports.CheckoutGateway) *Service {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Service{cfg: cfg, store: store, stripe: stripe}
}

func (s *Service) ProcessCompleted(ctx context.Context, sessionID, purchaseDate string) (Outcome, error) {
	has, err := s.store.Has(ctx, sessionID, s.cfg.PaymentLinkID, s.cfg.PriceID)
	if errors.Is(err, ports.ErrStoreUnavailable) {
		return OutcomeIgnored, ErrReceiptStore
	}
	if err != nil {
		return OutcomeIgnored, ErrReceiptStore
	}
	if has {
		return OutcomeIgnored, nil
	}
	session, err := s.stripe.Retrieve(ctx, sessionID, s.cfg.Live)
	if err != nil {
		return OutcomeIgnored, ErrVerification
	}
	if session.Status != "complete" || session.PaymentStatus != "paid" || session.Mode != "payment" || session.PaymentLink != s.cfg.PaymentLinkID {
		return OutcomeIgnored, nil
	}
	if session.Currency == "" || session.AmountSubtotal == nil || session.AmountTotal == nil ||
		session.AmountDiscount == nil || session.LineItemsHaveMore == nil {
		return OutcomeIgnored, ErrVerification
	}
	if session.Currency != domain.ProCurrency || *session.AmountSubtotal != domain.ProAmountMinor || *session.AmountTotal < domain.ProAmountMinor ||
		*session.AmountDiscount != 0 || !session.HasSingleUnit(s.cfg.PriceID) {
		return OutcomeIgnored, nil
	}
	if s.cfg.Live {
		paid, err := session.PaymentIntent.ConfirmedPayment(*session.AmountTotal)
		if err != nil {
			return OutcomeIgnored, ErrVerification
		}
		if !paid {
			return OutcomeIgnored, nil
		}
	}
	receipt := domain.Receipt{
		SessionID: sessionID, PurchaseDate: purchaseDate, PaymentLinkID: s.cfg.PaymentLinkID, PriceID: s.cfg.PriceID,
		BuyerName: strings.TrimSpace(session.CustomerName), BuyerEmail: domain.NormalizeEmail(session.CustomerEmail),
		AmountMinor: *session.AmountSubtotal, Currency: session.Currency,
	}
	if err := receipt.Validate(); err != nil {
		return OutcomeIgnored, ErrVerification
	}
	if err := s.store.Save(ctx, receipt); err != nil {
		return OutcomeIgnored, ErrReceiptStore
	}
	return OutcomeReceipt, nil
}
