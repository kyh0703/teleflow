package txpool

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"teleflow/internal/core/execution/domain"
	"teleflow/internal/core/execution/ports"
)

func TestLoadPlanRepeatsUntilDurationAndFreezesOnPause(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		control := NewLoadControl(100, 4, nil)
		var stages []int
		var final LoadState
		pool := CallTxPool{
			Max: 20, Control: control,
			Plan: &domain.LoadPlan{Repeat: true, DurationSeconds: 3, Stages: []domain.LoadStage{
				{Seconds: 1, CPS: 1, Concurrent: 1}, {Seconds: 1, CPS: 2, Concurrent: 2},
			}},
			OnState: func(state LoadState) {
				if final.Stage != state.Stage {
					stages = append(stages, state.Stage)
				}
				final = state
			},
		}
		start := time.Now()
		var starts []time.Duration
		done := make(chan error, 1)
		go func() {
			done <- pool.Run(t.Context(), func(int) (Tx, error) {
				starts = append(starts, time.Since(start))
				return funcTx{}, nil
			})
		}()
		time.Sleep(250 * time.Millisecond)
		if err := control.Control("pause", 0); err != nil {
			t.Fatal(err)
		}
		time.Sleep(5 * time.Second)
		synctest.Wait()
		if !final.Paused || len(starts) != 1 || final.Stage != 1 {
			t.Fatalf("plan advanced while paused: %+v %v", final, starts)
		}
		if err := control.Control("resume", 0); err != nil {
			t.Fatal(err)
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(stages, []int{1, 2, 1}) || !slices.Equal(starts, []time.Duration{0, 6 * time.Second, 6500 * time.Millisecond, 7 * time.Second}) || time.Since(start) != 8*time.Second || final.StopReason == "" {
			t.Fatalf("stages=%v starts=%v elapsed=%v state=%+v", stages, starts, time.Since(start), final)
		}
	})
}

func TestLoadPlanDrainsSaturatedCalls(t *testing.T) {
	for _, manual := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			control := NewLoadControl(100, 2, nil)
			var state LoadState
			pool := CallTxPool{
				Max: 5, Control: control, OnState: func(s LoadState) { state = s },
				Plan: &domain.LoadPlan{Stages: []domain.LoadStage{{Seconds: 1, CPS: 4, Concurrent: 1}}},
			}
			done := make(chan error, 1)
			release := make(chan struct{})
			started := 0
			go func() {
				done <- pool.Run(t.Context(), func(int) (Tx, error) {
					started++
					return funcTx{run: func(ctx context.Context) error {
						select {
						case <-release:
							return nil
						case <-ctx.Done():
							return ctx.Err()
						}
					}}, nil
				})
			}()
			synctest.Wait()
			if manual {
				if err := control.Control("drain", 0); err != nil {
					t.Fatal(err)
				}
			} else {
				time.Sleep(time.Second)
			}
			synctest.Wait()
			if !state.Draining || state.StopReason == "" || started != 1 || len(done) != 0 || control.Control("resume", 0) == nil {
				t.Fatalf("unexpected drain: %+v, starts=%d", state, started)
			}
			close(release)
			if err := <-done; err != nil || started != 1 {
				t.Fatalf("drain ended with %v, starts=%d", err, started)
			}
		})
	}
}

func TestLoadPlanLiveTotalHonorsRowsAndAcceptedStarts(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		control := NewLoadControl(10, 5, nil)
		var final LoadState
		badHeader := errors.New("invalid expanded header")
		pool := CallTxPool{CPS: 1, Max: 2, MaxTotal: 5, Workers: 1, Control: control, OnState: func(s LoadState) { final = s }, ValidateTotal: func(n int) error {
			if n == 5 {
				return badHeader
			}
			return nil
		}}
		var calls []int
		done := make(chan error, 1)
		go func() {
			done <- pool.Run(t.Context(), func(i int) (Tx, error) {
				calls = append(calls, i)
				return funcTx{}, nil
			})
		}()
		synctest.Wait()
		if control.Control("total", 6) == nil || control.Control("total", 0) == nil || control.SetLoad(1, 3) == nil {
			t.Fatal("accepted total outside CSV or workers beyond plan")
		}
		if err := control.Control("total", 5); !errors.Is(err, badHeader) {
			t.Fatalf("expected CSV error, got %v", err)
		}
		if err := control.Control("total", 4); err != nil {
			t.Fatal(err)
		}
		if err := control.SetLoad(1, 3); err != nil {
			t.Fatal(err)
		}
		time.Sleep(1500 * time.Millisecond)
		if control.Control("total", 1) == nil {
			t.Fatal("accepted fewer calls than already dispatched")
		}
		if err := control.Control("total", 3); err != nil {
			t.Fatal(err)
		}
		if err := <-done; err != nil || !slices.Equal(calls, []int{0, 1, 2}) || final.Planned != 3 {
			t.Fatalf("live plan: %v, calls=%v, err=%v", final, calls, err)
		}
	})
}

func TestLoadPlanThresholdDrainsWithoutAdmittingMoreCalls(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var state LoadState
		var failures atomic.Int32
		pool := CallTxPool{
			Max: 10, CPS: 10, Workers: 2, Plan: &domain.LoadPlan{MaxFailures: 1},
			Sample:  func() ports.PoolLoadSample { return ports.PoolLoadSample{ConsecutiveFailures: int(failures.Load())} },
			OnState: func(s LoadState) { state = s },
		}
		release := make(chan struct{})
		done := make(chan error, 1)
		calls := 0
		go func() {
			done <- pool.Run(t.Context(), func(i int) (Tx, error) {
				calls++
				return funcTx{run: func(ctx context.Context) error {
					if i == 0 {
						time.Sleep(300 * time.Millisecond)
						failures.Store(1)
						return nil
					}
					select {
					case <-ctx.Done():
						return ctx.Err()
					case <-release:
						return nil
					}
				}}, nil
			})
		}()
		time.Sleep(time.Second)
		synctest.Wait()
		if !state.Draining || state.StopReason == "" || calls != 2 || len(done) != 0 {
			t.Fatalf("threshold did not drain: calls=%d state=%+v", calls, state)
		}
		close(release)
		if err := <-done; err == nil || !strings.Contains(err.Error(), state.StopReason) {
			t.Fatalf("missing threshold failure: %v", err)
		}
	})
}

func TestLoadPlanCancellationReleasesPausedPool(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		control := NewLoadControl(10, 1, nil)
		pool := CallTxPool{Max: 5, Control: control}
		done := make(chan error, 1)
		closed := false
		go func() {
			done <- pool.Run(ctx, func(int) (Tx, error) {
				return funcTx{
					run: func(ctx context.Context) error {
						<-ctx.Done()
						return ctx.Err()
					},
					close: func() error {
						closed = true
						return nil
					},
				}, nil
			})
		}()
		synctest.Wait()
		if err := control.Control("pause", 0); err != nil {
			t.Fatal(err)
		}
		cancel()
		if err := <-done; !errors.Is(err, context.Canceled) || !closed || control.Control("resume", 0) == nil {
			t.Fatalf("paused cancellation: closed=%v err=%v", closed, err)
		}
	})
}

func TestLoadPlanThresholdsFailEvenOnLastCompletion(t *testing.T) {
	zero := 0.0
	for _, tc := range []struct {
		name   string
		plan   domain.LoadPlan
		sample ports.PoolLoadSample
		fail   bool
	}{
		{"pending excluded", domain.LoadPlan{MinASR: 80}, ports.PoolLoadSample{Invites: 10, Resolved: 1, Answered: 1}, false},
		{"ASR", domain.LoadPlan{MinASR: 80}, ports.PoolLoadSample{Invites: 10, Resolved: 2, Answered: 1}, true},
		{"waiting for answers", domain.LoadPlan{MinASR: 80, MinSamples: 2}, ports.PoolLoadSample{Invites: 5, Resolved: 1}, false},
		{"PDD", domain.LoadPlan{MaxPDDMS: 400}, ports.PoolLoadSample{PDDSamples: 1, PDDMS: 400.1}, true},
		{"PDD waiting for samples", domain.LoadPlan{MaxPDDMS: 400, MinSamples: 2}, ports.PoolLoadSample{Resolved: 10, PDDSamples: 1, PDDMS: 400.1}, false},
		{"loss", domain.LoadPlan{MaxLossPercent: &zero}, ports.PoolLoadSample{RTPSamples: 1, LossPercent: 0.1}, true},
		{"loss waiting for samples", domain.LoadPlan{MaxLossPercent: &zero, MinSamples: 2}, ports.PoolLoadSample{Resolved: 10, RTPSamples: 1, LossPercent: 0.1}, false},
		{"consecutive", domain.LoadPlan{MaxFailures: 2, MinSamples: 10}, ports.PoolLoadSample{ConsecutiveFailures: 2}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var state LoadState
			var completed atomic.Bool
			pool := CallTxPool{Max: 1, Plan: &tc.plan, Sample: func() ports.PoolLoadSample {
				if completed.Load() {
					return tc.sample
				}
				return ports.PoolLoadSample{}
			}, OnState: func(s LoadState) { state = s }}
			err := pool.Run(t.Context(), func(int) (Tx, error) {
				return funcTx{close: func() error { completed.Store(true); return nil }}, nil
			})
			if (err != nil) != tc.fail || tc.fail && (state.StopReason == "" || !strings.Contains(err.Error(), state.StopReason)) {
				t.Fatalf("threshold: state=%+v err=%v", state, err)
			}
		})
	}
}
