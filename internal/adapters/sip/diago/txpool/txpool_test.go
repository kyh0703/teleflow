package txpool

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"testing/synctest"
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

func TestCallTxPoolRepacesPendingStartWithoutCatchUp(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		control := NewLoadControl(100, 2, nil)
		pool := CallTxPool{CPS: 1, Max: 4, Workers: 1, Control: control}
		starts := make(chan time.Time, 4)
		release := make(chan struct{})
		done := make(chan error, 1)
		go func() {
			done <- pool.Run(t.Context(), func(i int) (Tx, error) {
				return funcTx{run: func(context.Context) error {
					starts <- time.Now()
					if i == 2 {
						<-release
					}
					return nil
				}}, nil
			})
		}()
		first := <-starts
		time.Sleep(40 * time.Millisecond)
		if err := control.SetLoad(10, 1); err != nil {
			t.Fatal(err)
		}
		if elapsed := (<-starts).Sub(first); elapsed != 100*time.Millisecond {
			t.Fatalf("accelerated call started at %s", elapsed)
		}
		if err := control.SetLoad(2, 1); err != nil {
			t.Fatal(err)
		}
		if elapsed := (<-starts).Sub(first); elapsed != 600*time.Millisecond {
			t.Fatalf("slowed call started at %s", elapsed)
		}
		time.Sleep(1250 * time.Millisecond)
		close(release)
		if elapsed := (<-starts).Sub(first); elapsed != 1850*time.Millisecond {
			t.Fatalf("backlogged call started at %s", elapsed)
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		if err := control.SetLoad(5, 1); err == nil {
			t.Fatal("completed pool accepted an update")
		}
	})
}

func TestCallTxPoolResizesWithoutPreemptingActiveCalls(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		control := NewLoadControl(100, 3, nil)
		pool := CallTxPool{CPS: 10, Max: 8, Workers: 2, Control: control}
		starts := make(chan time.Time, 8)
		release := make(chan struct{})
		done := make(chan error, 1)
		go func() {
			done <- pool.Run(ctx, func(int) (Tx, error) {
				return funcTx{run: func(ctx context.Context) error {
					starts <- time.Now()
					select {
					case <-release:
						return nil
					case <-ctx.Done():
						return ctx.Err()
					}
				}}, nil
			})
		}()
		<-starts
		<-starts
		for _, invalid := range [][2]int{{0, 1}, {2, 0}, {101, 2}, {2, 4}} {
			if err := control.SetLoad(invalid[0], invalid[1]); err == nil {
				t.Fatalf("accepted invalid target %v", invalid)
			}
		}
		if err := control.SetLoad(10, 1); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
		release <- struct{}{}
		synctest.Wait()
		if len(starts) != 0 {
			t.Fatal("admitted work before reaching the lower limit")
		}
		if err := control.SetLoad(10, 3); err != nil {
			t.Fatal(err)
		}
		now := time.Now()
		if start := <-starts; !start.Equal(now) {
			t.Fatalf("increased concurrency did not wake a saturated scheduler: %s", start.Sub(now))
		}
		if gap := (<-starts).Sub(now); gap != 100*time.Millisecond {
			t.Fatalf("replayed missed starts after saturation: gap %s", gap)
		}
		time.Sleep(time.Second)
		if len(starts) != 0 {
			t.Fatal("active calls were preempted or concurrency exceeded")
		}
		cancel()
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Fatalf("cancel returned %v", err)
		}
		if err := control.SetLoad(10, 2); err == nil {
			t.Fatal("canceled pool accepted an update")
		}
	})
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
