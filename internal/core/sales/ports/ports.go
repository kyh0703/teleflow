package ports

import (
	"context"
	"errors"

	"teleflow/internal/core/sales/domain"
)

var ErrStoreUnavailable = errors.New("receipt store unavailable")

type ReceiptStore interface {
	Has(ctx context.Context, sessionID, paymentLinkID, priceID string) (bool, error)
	Save(ctx context.Context, receipt domain.Receipt) error
}

type CheckoutGateway interface {
	Retrieve(ctx context.Context, sessionID string, live bool) (domain.CheckoutSession, error)
}
