package diago

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestPoolLoadMeterMeasuresDispatchRateAndActiveSlots(t *testing.T) {
	start := time.Unix(100, 0)
	meter := newPoolLoadMeter("load-a", 8, start)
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
	if !final.Final || final.CPS != 1 || final.Active != 0 || final.Started != 3 || final.Failed != 1 {
		t.Fatalf("partial window or cancellation counted incorrectly: %+v", final)
	}
}

func TestPoolLoadMeterFinalSampleRightAfterTickStaysNearTarget(t *testing.T) {
	start := time.Unix(100, 0)
	meter := newPoolLoadMeter("load", 2, start)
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
	meter := newPoolLoadMeter("fast", 20, start)
	meter.begin()
	meter.end(nil)
	sample := meter.sample(start.Add(250*time.Millisecond), true)
	if sample.CPS != 4 || sample.Active != 0 || sample.PeakActive != 1 {
		t.Fatalf("short call disappeared from samples: %+v", sample)
	}
}
