package main

import (
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"net/netip"
	"os"
	"time"

	"teleflow/internal/adapters/http/checkoutwebhook"
)

func main() {
	if err := run(os.Args[1:]); err != nil && !errors.Is(err, flag.ErrHelp) {
		log.Fatal(err)
	}
}

func run(args []string) error {
	var cfg checkoutwebhook.Config
	flags := flag.NewFlagSet("checkout-webhook", flag.ContinueOnError)
	listen := flags.String("listen", "127.0.0.1:4242", "numeric loopback address and port")
	flags.StringVar(&cfg.ReceiptsDir, "receipts-dir", "", "existing private receipts directory")
	flags.StringVar(&cfg.PaymentLinkID, "payment-link-id", "", "expected Stripe Payment Link ID")
	flags.StringVar(&cfg.PriceID, "price-id", "", "expected Stripe Price ID")
	flags.BoolVar(&cfg.Live, "live", false, "verify live payments with STRIPE_LIVE_API_KEY and STRIPE_LIVE_WEBHOOK_SECRET")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("checkout-webhook does not accept positional arguments")
	}
	addr, err := loopbackAddress(*listen)
	if err != nil {
		return err
	}
	if cfg.Live {
		cfg.WebhookSecret = os.Getenv("STRIPE_LIVE_WEBHOOK_SECRET")
		cfg.APIKey = os.Getenv("STRIPE_LIVE_API_KEY")
	} else {
		cfg.WebhookSecret = os.Getenv("STRIPE_WEBHOOK_SECRET")
		cfg.APIKey = os.Getenv("STRIPE_API_KEY")
	}
	handler, err := checkoutwebhook.New(cfg)
	if err != nil {
		return err
	}
	server := http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	if err := server.ListenAndServe(); err != nil {
		return fmt.Errorf("serve checkout webhook: %w", err)
	}
	return nil
}

func loopbackAddress(value string) (string, error) {
	addr, err := netip.ParseAddrPort(value)
	if err != nil || !addr.Addr().Unmap().IsLoopback() || addr.Addr().Zone() != "" {
		return "", errors.New("--listen must be a numeric loopback address and port")
	}
	return netip.AddrPortFrom(addr.Addr().Unmap(), addr.Port()).String(), nil
}
