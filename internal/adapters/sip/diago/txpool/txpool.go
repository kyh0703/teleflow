package txpool

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"
)

// Tx is the common execution unit for bounded transaction pools.
type Tx interface {
	Run(ctx context.Context) error
	Close() error
}

// Runner executes Tx values with a bounded worker count and cancels all workers
// after the first transaction error.
type Runner struct {
	Workers int
}

func (r Runner) workerCount() int {
	if r.Workers <= 0 {
		return 1
	}
	return r.Workers
}

// Run consumes transactions until txs is closed, ctx is canceled, or the first
// transaction error is observed.
func (r Runner) Run(ctx context.Context, txs <-chan Tx) error {
	if ctx == nil {
		ctx = context.Background()
	}
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	var wg sync.WaitGroup
	var errMu sync.Mutex
	var firstErr error

	recordErr := func(err error) {
		if err == nil {
			return
		}
		errMu.Lock()
		if firstErr == nil {
			firstErr = err
			cancel()
		}
		errMu.Unlock()
	}

	for i := 0; i < r.workerCount(); i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-runCtx.Done():
					return
				case tx, ok := <-txs:
					if !ok {
						return
					}
					if tx == nil {
						continue
					}
					runErr := tx.Run(runCtx)
					closeErr := tx.Close()
					recordErr(errors.Join(runErr, closeErr))
				}
			}
		}()
	}

	wg.Wait()

	errMu.Lock()
	defer errMu.Unlock()
	if firstErr != nil {
		return firstErr
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return nil
}

// RunBatch runs a finite set of transactions using the runner's worker count.
func (r Runner) RunBatch(ctx context.Context, txs []Tx) error {
	if len(txs) == 0 {
		if ctx != nil {
			return ctx.Err()
		}
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}

	jobs := make(chan Tx)
	errCh := make(chan error, 1)
	go func() {
		defer close(errCh)
		errCh <- r.Run(ctx, jobs)
	}()

	for _, tx := range txs {
		select {
		case <-ctx.Done():
			close(jobs)
			err := <-errCh
			if err != nil {
				return err
			}
			return ctx.Err()
		case err := <-errCh:
			close(jobs)
			return err
		case jobs <- tx:
		}
	}
	close(jobs)
	return <-errCh
}

// RegisterTxPool runs initial REGISTER transactions and shared keepalive
// qualify transactions without creating one long-lived goroutine per DN.
type RegisterTxPool struct {
	Workers int
}

func (p RegisterTxPool) Register(ctx context.Context, txs []Tx) error {
	return Runner{Workers: p.Workers}.RunBatch(ctx, txs)
}

// KeepAlive schedules every transaction once per interval and runs them through
// a bounded worker pool. The returned channel emits the first non-cancel error.
func (p RegisterTxPool) KeepAlive(ctx context.Context, interval time.Duration, txs []Tx) <-chan error {
	if ctx == nil {
		ctx = context.Background()
	}
	errCh := make(chan error, 1)
	go func() {
		defer close(errCh)
		if len(txs) == 0 {
			<-ctx.Done()
			return
		}
		if interval <= 0 {
			interval = 30 * time.Second
		}

		runCtx, cancel := context.WithCancel(ctx)
		defer cancel()

		jobs := make(chan Tx)
		runErrCh := make(chan error, 1)
		go func() {
			defer close(runErrCh)
			runErrCh <- Runner{Workers: p.Workers}.Run(runCtx, jobs)
		}()

		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		defer func() {
			close(jobs)
			cancel()
			if err := <-runErrCh; err != nil && !isContextDone(err) {
				errCh <- err
			}
		}()

		for {
			select {
			case <-runCtx.Done():
				return
			case err := <-runErrCh:
				if err != nil && !isContextDone(err) {
					errCh <- err
				}
				return
			case <-ticker.C:
				for _, tx := range txs {
					select {
					case <-runCtx.Done():
						return
					case err := <-runErrCh:
						if err != nil && !isContextDone(err) {
							errCh <- err
						}
						return
					case jobs <- tx:
					}
				}
			}
		}
	}()
	return errCh
}

// CallTxPool launches call transactions with CPS pacing and a fixed worker
// count. The transaction Run method should hold the worker until its active call
// slot can be released.
type CallTxPool struct {
	CPS     int
	Max     int
	Workers int
}

func (p CallTxPool) Run(ctx context.Context, newTx func(callIndex int) (Tx, error)) error {
	if p.Max <= 0 {
		return nil
	}
	if p.CPS <= 0 {
		p.CPS = 1
	}
	if p.Workers <= 0 {
		p.Workers = 1
	}
	if newTx == nil {
		return fmt.Errorf("call tx factory is nil")
	}
	if ctx == nil {
		ctx = context.Background()
	}

	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	jobs := make(chan Tx)
	runErrCh := make(chan error, 1)
	go func() {
		defer close(runErrCh)
		runErrCh <- Runner{Workers: p.Workers}.Run(runCtx, jobs)
	}()

	interval := time.Second / time.Duration(p.CPS)
	if interval <= 0 {
		interval = time.Nanosecond
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for callIndex := 0; callIndex < p.Max; callIndex++ {
		if callIndex > 0 {
			select {
			case <-runCtx.Done():
				close(jobs)
				err := <-runErrCh
				return firstNonNil(err, runCtx.Err())
			case err := <-runErrCh:
				close(jobs)
				return err
			case <-ticker.C:
			}
		}

		tx, err := newTx(callIndex)
		if err != nil {
			close(jobs)
			cancel()
			<-runErrCh
			return err
		}

		select {
		case <-runCtx.Done():
			close(jobs)
			err := <-runErrCh
			return firstNonNil(err, runCtx.Err())
		case err := <-runErrCh:
			close(jobs)
			return err
		case jobs <- tx:
		}
	}

	close(jobs)
	return <-runErrCh
}

func firstNonNil(errs ...error) error {
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

func isContextDone(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}
