package diago

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/emiago/diago"
	"github.com/emiago/sipgo/sip"

	"teleflow/internal/core/execution/compiler"
)

type timedPoolRegistration struct {
	stubRegisterTransaction
	sent chan<- time.Time
}

func (tx timedPoolRegistration) Register(context.Context) error {
	tx.sent <- time.Now()
	return nil
}

func TestPoolRegistrationPacing(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		graph, err := compiler.ParseScenario(`{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"20","endDn":"23","registerCps":2,"pbxHost":"127.0.0.1","cps":100,"maxCall":4,"concurrencyCall":4}}],"edges":[]}`)
		if err != nil {
			t.Fatal(err)
		}
		chain := graph.Instances["pool"]
		engine := NewEngine(nil)
		engine.im.instances["pool"] = &ManagedInstance{Config: chain.Config}
		original := newRegisterTransaction
		defer func() { newRegisterTransaction = original }()
		sent := make(chan time.Time, 4)
		newRegisterTransaction = func(context.Context, *ManagedInstance, sip.Uri, diago.RegisterOptions) (registerTransaction, error) {
			return timedPoolRegistration{sent: sent}, nil
		}
		start := time.Now()
		ctx, cancel := context.WithTimeout(t.Context(), 1100*time.Millisecond)
		defer cancel()
		_, err = engine.startPoolRegistrations(ctx, "pool", chain, false, new(atomic.Int64))
		if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) != 1100*time.Millisecond {
			t.Fatalf("registration did not stop at cancellation: %v after %s", err, time.Since(start))
		}
		if len(sent) != 3 {
			t.Fatalf("expected three paced starts before timeout, got %d", len(sent))
		}
		for _, want := range []time.Duration{0, 500 * time.Millisecond, time.Second} {
			if got := (<-sent).Sub(start); got != want {
				t.Fatalf("REGISTER started at %v, want %v", got, want)
			}
		}
	})
}
