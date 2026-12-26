package txpool

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

// Tx is the common execution unit for bounded transaction pools.
type Tx interface {
	Run(ctx context.Context) error
	Close() error
}

// Runner executes Tx values with a bounded worker count and cancels all workers
// once FailureLimit transactions have failed. A limit below 1 means 1.
type Runner struct {
	Workers      int
	FailureLimit int
}

func (r Runner) workerCount() int {
	if r.Workers <= 0 {
		return 1
	}
	return r.Workers
}

// Run consumes transactions until txs is closed, ctx is canceled, or the
// failure limit is reached. It returns the first transaction error.
func (r Runner) Run(ctx context.Context, txs <-chan Tx) error {
	if ctx == nil {
		ctx = context.Background()
	}
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	var wg sync.WaitGroup
	var errMu sync.Mutex
	var firstErr error
	failures := 0

	recordErr := func(err error) {
		if err == nil {
			return
		}
		errMu.Lock()
		if firstErr == nil {
			firstErr = err
		}
		failures++
		if failures >= r.FailureLimit {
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
					if runCtx.Err() != nil {
						return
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
	Workers      int
	FailureLimit int
}

func (p RegisterTxPool) Register(ctx context.Context, txs []Tx) error {
	return Runner{Workers: p.Workers, FailureLimit: p.FailureLimit}.RunBatch(ctx, txs)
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

type loadTarget struct {
	cps, concurrency int
}

type loadUpdate struct {
	action string
	value  int
	target loadTarget
	reply  chan error
}

type LoadControl struct {
	limit    loadTarget
	updates  chan loadUpdate
	done     chan struct{}
	onChange func(cps, concurrency int)
}

func NewLoadControl(maxCPS, maxConcurrency int, onChange func(cps, concurrency int)) *LoadControl {
	return &LoadControl{
		limit: loadTarget{maxCPS, maxConcurrency}, updates: make(chan loadUpdate),
		done: make(chan struct{}), onChange: onChange,
	}
}

func (c *LoadControl) SetLoad(cps, concurrency int) error {
	if cps < 1 || cps > c.limit.cps {
		return fmt.Errorf("CPS must be between 1 and %d", c.limit.cps)
	}
	if concurrency < 1 || concurrency > c.limit.concurrency {
		return fmt.Errorf("concurrency must be between 1 and %d", c.limit.concurrency)
	}
	return c.update(loadUpdate{target: loadTarget{cps, concurrency}})
}

func (c *LoadControl) Control(action string, value int) error {
	switch action {
	case "pause", "resume", "drain", "total":
		return c.update(loadUpdate{action: action, value: value})
	default:
		return errors.New("unknown pool control action")
	}
}

func (c *LoadControl) update(change loadUpdate) error {
	change.reply = make(chan error)
	select {
	case <-c.done:
		return errors.New("pool is no longer scheduling calls")
	case c.updates <- change:
		return <-change.reply
	}
}

type LoadState struct {
	Stage      int
	Planned    int
	Paused     bool
	Draining   bool
	StopReason string
}

type CallTxPool struct {
	StartPaused   bool
	CPS           int
	Max           int
	Workers       int
	Control       *LoadControl
	Plan          *domain.LoadPlan
	MaxTotal      int
	ValidateTotal func(int) error
	Reserve       func(index int, now time.Time) time.Duration
	Sample        func() ports.PoolLoadSample
	OnState       func(LoadState)
}

func (p CallTxPool) Run(ctx context.Context, newTx func(callIndex int) (Tx, error)) error {
	if ctx == nil {
		ctx = context.Background()
	}
	runCtx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	s := callSchedule{
		CallTxPool: p,
		LoadState:  LoadState{Planned: p.Max},
		target:     loadTarget{max(p.CPS, 1), max(p.Workers, 1)},
	}
	completed := make(chan struct{})
	err := s.schedule(runCtx, cancel, completed, newTx)
	for range s.active {
		<-completed
		if err == nil && ctx.Err() == nil {
			err = s.checkThresholds()
		}
	}
	if err != nil {
		return err
	}
	return context.Cause(runCtx)
}

func (s *callSchedule) schedule(ctx context.Context, cancel context.CancelCauseFunc, completed chan struct{}, newTx func(int) (Tx, error)) error {
	var updates <-chan loadUpdate
	if s.Control != nil {
		updates = s.Control.updates
		defer close(s.Control.done)
	}
	if s.Max > 0 && newTx == nil {
		return errors.New("call tx factory is nil")
	}
	now := time.Now()
	if err := s.initialize(now); err != nil {
		return err
	}
	if s.StartPaused {
		if updates == nil {
			return errors.New("manual start requires pool control")
		}
		s.Paused = true
		s.pauseStart = now
		s.publish()
	}
	var timer *time.Timer
	for s.next < s.Planned && !s.Draining && ctx.Err() == nil {
		if err := s.checkThresholds(); err != nil {
			return err
		}
		now := time.Now()
		if !s.Paused && !s.advance(now) {
			break
		}
		select {
		case change := <-updates:
			change.reply <- s.apply(change)
			continue
		case <-completed:
			s.active--
			continue
		case <-ctx.Done():
			return nil
		default:
		}
		wait := s.wait(now)
		if wait == 0 {
			tx, err := newTx(s.next)
			if err != nil {
				cancel(err)
				break
			}
			s.next++
			s.last = time.Now()
			if tx != nil {
				s.active++
				go func() {
					if err := errors.Join(tx.Run(ctx), tx.Close()); err != nil {
						cancel(err)
					}
					completed <- struct{}{}
				}()
			}
			continue
		}
		var ready <-chan time.Time
		if wait > 0 {
			if timer == nil {
				timer = time.NewTimer(wait)
				defer timer.Stop()
			} else {
				timer.Reset(wait)
			}
			ready = timer.C
		}
		select {
		case <-ctx.Done():
			return nil
		case <-completed:
			s.active--
		case change := <-updates:
			change.reply <- s.apply(change)
		case <-ready:
		}
	}
	return nil
}

func isContextDone(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}
