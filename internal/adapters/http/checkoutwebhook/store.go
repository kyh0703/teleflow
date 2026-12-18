package checkoutwebhook

import (
	"net/http"

	"teleflow/internal/adapters/receipts"
	"teleflow/internal/adapters/stripe"
	"teleflow/internal/core/sales/ports"
)

func openStore(path string) (storeHandle, error) {
	s, err := receipts.Open(path)
	if err != nil {
		return nil, err
	}
	return s, nil
}

type storeHandle interface {
	ports.ReceiptStore
	Close() error
}

func newGateway(apiKey string, transport http.RoundTripper) ports.CheckoutGateway {
	return stripe.New(apiKey, transport)
}
