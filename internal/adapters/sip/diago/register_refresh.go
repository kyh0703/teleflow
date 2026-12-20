package diago

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/ports"
)

const (
	registerRefreshAttemptTimeout = 3 * time.Second
	registerRefreshRetryDelay     = 250 * time.Millisecond
	registerRefreshMaxRetryAfter  = 2 * time.Second
)

func (t *managedRegisterTransaction) refreshRegistration(ctx context.Context) error {
	err := t.refreshAttempt(ctx)
	if err == nil {
		return nil
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	delay, retry := registerRetryDelay(err)
	if !retry {
		return err
	}

	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
	}

	if err := t.refreshAttempt(ctx); err != nil {
		return fmt.Errorf("REGISTER refresh retry failed: %w", err)
	}
	return nil
}

func (t *managedRegisterTransaction) refreshAttempt(ctx context.Context) error {
	if err := t.refreshCtx.Err(); err != nil {
		return err
	}
	attempt, cancel := context.WithTimeoutCause(ctx, registerRefreshAttemptTimeout, sip.ErrTransactionTimeout)
	defer cancel()
	var err error
	if t.device || ports.SoakFromContext(ctx) != nil {
		err = t.register(attempt)
	} else {
		_, err = t.exchangeRegister(attempt, cloneRegisterRequestForRetry(t.origin))
	}
	if errors.Is(err, context.DeadlineExceeded) && context.Cause(attempt) == sip.ErrTransactionTimeout {
		return fmt.Errorf("REGISTER refresh: %w", sip.ErrTransactionTimeout)
	}
	return err
}

func registerRetryDelay(err error) (time.Duration, bool) {
	var rejected *diago.RegisterResponseError
	if errors.As(err, &rejected) {
		switch rejected.StatusCode() {
		case sip.StatusRequestTimeout, sip.StatusBadGateway, sip.StatusServiceUnavailable, sip.StatusGatewayTimeout:
		default:
			return 0, false
		}
		if header := rejected.RegisterRes.GetHeader("Retry-After"); header != nil {
			value := strings.TrimSpace(header.Value())
			if end := strings.IndexAny(value, " \t(;"); end >= 0 {
				value = value[:end]
			}
			seconds, err := strconv.ParseUint(value, 10, 32)
			if err != nil || seconds > uint64(registerRefreshMaxRetryAfter/time.Second) {
				return 0, false
			}
			return max(registerRefreshRetryDelay, time.Duration(seconds)*time.Second), true
		}
		return registerRefreshRetryDelay, true
	}

	switch {
	case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return 0, false
	case errors.Is(err, sip.ErrTransactionTimeout), errors.Is(err, sip.ErrTransactionTransport),
		errors.Is(err, net.ErrClosed), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF),
		errors.Is(err, syscall.ECONNREFUSED), errors.Is(err, syscall.ECONNRESET), errors.Is(err, syscall.ECONNABORTED),
		errors.Is(err, syscall.EPIPE), errors.Is(err, syscall.EHOSTUNREACH), errors.Is(err, syscall.ENETUNREACH):
		return registerRefreshRetryDelay, true
	}
	var dns *net.DNSError
	if errors.As(err, &dns) {
		return registerRefreshRetryDelay, dns.IsTimeout || dns.IsTemporary
	}
	var networkErr net.Error
	return registerRefreshRetryDelay, errors.As(err, &networkErr) && networkErr.Timeout()
}
