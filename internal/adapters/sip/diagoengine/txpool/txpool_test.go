package txpool

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

type funcTx struct {
	run   func(context.Context) error
	close func() error
}

func (tx funcTx) Run(ctx context.Context) error {
	if tx.run != nil {
		return tx.run(ctx)
	}
	return nil
}

func (tx funcTx) Close() error {
	if tx.close != nil {
		return tx.close()
	}
	return nil
}

func TestRunnerRunBatchBoundsWorkers(t *testing.T) {
	var active atomic.Int32
	var maxActive atomic.Int32

	txs := make([]Tx, 20)
	for i := range txs {
		txs[i] = funcTx{run: func(context.Context) error {
			now := active.Add(1)
			for {
				seen := maxActive.Load()
				if now <= seen || maxActive.CompareAndSwap(seen, now) {
					break
				}
			}
			time.Sleep(10 * time.Millisecond)
			active.Add(-1)
			return nil
		}}
	}

	if err := (Runner{Workers: 3}).RunBatch(context.Background(), txs); err != nil {
		t.Fatalf("RunBatch failed: %v", err)
	}
	if got := maxActive.Load(); got > 3 {
		t.Fatalf("expected at most 3 active workers, got %d", got)
	}
}

func TestRegisterTxPoolKeepAlivePropagatesFirstQualifyError(t *testing.T) {
	qualifyErr := errors.New("qualify failed")
	pool := RegisterTxPool{Workers: 1}

	errCh := pool.KeepAlive(context.Background(), time.Millisecond, []Tx{
		funcTx{run: func(context.Context) error {
			return qualifyErr
		}},
	})

	select {
	case err := <-errCh:
		if !errors.Is(err, qualifyErr) {
			t.Fatalf("expected qualify error, got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("expected keepalive error")
	}
}

func TestCallTxPoolStopsLaunchingAfterFirstWorkerError(t *testing.T) {
	callErr := errors.New("call failed")
	var created atomic.Int32

	err := (CallTxPool{CPS: 1000, Max: 5, Workers: 1}).Run(context.Background(), func(int) (Tx, error) {
		created.Add(1)
		return funcTx{run: func(context.Context) error {
			return callErr
		}}, nil
	})
	if !errors.Is(err, callErr) {
		t.Fatalf("expected call error, got %v", err)
	}
	if got := created.Load(); got != 1 {
		t.Fatalf("expected launch to stop after first call, got %d", got)
	}
}
