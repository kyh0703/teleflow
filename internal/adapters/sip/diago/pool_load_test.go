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
	if !final.Final || final.CPS != 2 || final.Active != 0 || final.Started != 3 || final.Failed != 1 {
		t.Fatalf("partial window or cancellation counted incorrectly: %+v", final)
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
