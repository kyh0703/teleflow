package diago

import (
	"context"
	"errors"
	"time"
)

func (t *managedRegisterTransaction) maintainSoakBinding(ctx context.Context) error {
	for {
		interval := min(t.opts.Expiry, t.expiry)
		deadline := time.Now().Add(t.expiry)
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.refreshCtx.Done():
			return t.refreshCtx.Err()
		case <-time.After(interval - interval/4):
		}
		attempt, cancel := context.WithDeadline(ctx, deadline)
		err := t.Qualify(attempt)
		cancel()
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if errors.Is(err, context.DeadlineExceeded) || !time.Now().Before(deadline) {
			return errors.New("REGISTER binding expired before successful refresh")
		}
		if err != nil {
			return err
		}
	}
}
