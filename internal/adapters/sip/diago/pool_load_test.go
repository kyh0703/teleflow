package diago

import (
	"context"
	"errors"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"teleflow/internal/core/execution/compiler"
	"teleflow/internal/core/execution/ports"
)

func TestPoolLoadFailureBurstBeforeNextRateSample(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		events := &TestEventEmitter{}
		initial := ports.PoolLoadSample{Planned: 3}
		meter := newPoolLoadMeter(initial, time.Now())
		done := make(chan struct{})
		defer close(done)
		go meter.publish(events, initial, done)
		synctest.Wait()
		for _, err := range []error{errors.New("busy"), context.DeadlineExceeded, errors.New("rejected")} {
			meter.begin()
			meter.end(err)
		}
		time.Sleep(150 * time.Millisecond)
		synctest.Wait()
		samples := events.GetEventsByName(ports.EventPoolLoad)
		latest := samples[len(samples)-1].Data["sample"].(ports.PoolLoadSample)
		if latest.Failed != 2 || latest.TimedOut != 1 || len(samples) != 2 {
			t.Fatalf("expected coalesced failures before the next second, got %+v", samples)
		}
	})
}

func TestExecuteStartPoolAppliesAndReportsLiveLoad(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		graph, err := compiler.ParseScenario(`{"nodes":[
			{"id":"pool","type":"trunkPool","data":{"pbxHost":"127.0.0.1","cps":1,"maxCall":3,"concurrencyCall":1}},
			{"id":"hold","type":"event","data":{"event":"Timeout","timeout":1500}}
		],"edges":[{"id":"e","source":"pool","target":"hold"}]}`)
		if err != nil {
			t.Fatal(err)
		}
		events := &TestEventEmitter{}
		engine := NewEngine(nil)
		engine.SetEventEmitter(events)
		engine.executor = NewExecutor(engine, engine.im)
		done := make(chan error, 1)
		go func() { done <- engine.executeStartPool(t.Context(), "pool", graph.Instances["pool"]) }()
		synctest.Wait()
		set := engine.PoolLoadSetter("pool")
		if set == nil {
			t.Fatal("missing active pool")
		}
		samples := func() ports.PoolLoadSample {
			t.Helper()
			all := events.GetEventsByName(ports.EventPoolLoad)
			if len(all) == 0 {
				t.Fatal("missing load sample")
			}
			return all[len(all)-1].Data["sample"].(ports.PoolLoadSample)
		}
		initial := samples()
		if initial.MaxConcurrency != 3 || initial.TargetConcurrency != 1 || initial.TargetCPS != 1 || initial.MaxCPS < 10 {
			t.Fatalf("initial limits: %+v", initial)
		}
		if err := set(10, 4); err == nil {
			t.Fatal("accepted more workers than planned calls")
		}
		if err := set(10, 2); err != nil {
			t.Fatal(err)
		}
		synctest.Wait()
		if sample := samples(); sample.TargetConcurrency != 2 || sample.TargetCPS != 10 || sample.Final {
			t.Fatalf("missing immediate target update: %+v", sample)
		}
		time.Sleep(time.Second)
		synctest.Wait()
		if sample := samples(); sample.Active != 2 || sample.CPS != 2 || sample.Started != 2 {
			t.Fatalf("target change distorted rate or did not reach workers: %+v", sample)
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		final := samples()
		if !final.Final || final.Succeeded != 3 || final.PeakActive != 2 || final.TargetCPS != 10 || final.TargetConcurrency != 2 {
			t.Fatalf("final sample: %+v", final)
		}
		if engine.PoolLoadSetter("pool") != nil || set(4, 1) == nil {
			t.Fatal("completed pool still accepts changes")
		}
		for _, event := range events.GetEventsByName(EventActionLog) {
			message, _ := event.Data["message"].(string)
			if strings.Contains(message, "cps=10") && strings.Contains(message, "concurrencyCall=2") {
				return
			}
		}
		t.Fatal("missing load change in run log")
	})
}

func TestPoolLoadMeterMeasuresDispatchRateAndActiveSlots(t *testing.T) {
	start := time.Unix(100, 0)
	meter := newPoolLoadMeter(ports.PoolLoadSample{PoolID: "load-a", TargetCPS: 8, Planned: 5}, start)
	meter.begin()
	meter.begin()
	meter.end(errors.New("call chain failed"))
	one := meter.sample(start.Add(time.Second), false)
	if one.PoolID != "load-a" || one.ElapsedMS != 1000 || one.CPS != 2 || one.TargetCPS != 8 ||
		one.Active != 1 || one.PeakActive != 2 || one.Started != 2 || one.Failed != 1 {
		t.Fatalf("unexpected first sample: %+v", one)
	}
	meter.begin()
	meter.end(context.Canceled)
	meter.end(nil)
	final := meter.sample(start.Add(1500*time.Millisecond), true)
	if !final.Final || final.CPS != 1 || final.Active != 0 || final.Started != 3 || final.Failed != 1 ||
		final.Planned != 5 || final.Succeeded != 1 || final.Canceled != 1 || final.TimedOut != 0 || final.NotStarted != 2 {
		t.Fatalf("partial window or cancellation counted incorrectly: %+v", final)
	}
}

func TestPoolLoadMeterFinalSampleRightAfterTickStaysNearTarget(t *testing.T) {
	start := time.Unix(100, 0)
	meter := newPoolLoadMeter(ports.PoolLoadSample{PoolID: "load", TargetCPS: 2, Planned: 3}, start)
	for range 2 {
		meter.begin()
	}
	meter.sample(start.Add(10*time.Second), false)
	meter.begin()
	final := meter.sample(start.Add(10*time.Second+51*time.Microsecond), true)
	if final.CPS != 1 {
		t.Fatalf("final sample 51µs after the last tick reported %v CPS for one start", final.CPS)
	}
}

func TestPoolLoadMeterKeepsPeakForCallsBetweenSamples(t *testing.T) {
	start := time.Unix(100, 0)
	meter := newPoolLoadMeter(ports.PoolLoadSample{PoolID: "fast", TargetCPS: 20, Planned: 1}, start)
	meter.begin()
	meter.end(nil)
	sample := meter.sample(start.Add(250*time.Millisecond), true)
	if sample.CPS != 4 || sample.Active != 0 || sample.PeakActive != 1 {
		t.Fatalf("short call disappeared from samples: %+v", sample)
	}
}
