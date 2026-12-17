package diago

import (
	"runtime"
	"testing"
	"time"

	"teleflow/internal/core/execution/ports"
)

func TestPoolNetworkUsesElapsedTimeAndExcludesPriorTraffic(t *testing.T) {
	start := time.Now()
	traffic := &poolTraffic{}
	traffic.ObserveNetworkBytes(200, true)
	m := newPoolLoadMeter(ports.PoolLoadSample{}, start)
	m.startResources(traffic)
	traffic.ObserveNetworkBytes(500, true)
	traffic.ObserveNetworkBytes(125, false)
	traffic.ObserveNetworkBytes(250, true)
	traffic.ObserveNetworkBytes(375, false)
	first := m.sample(start.Add(2*time.Second), false)
	if !first.NetworkMeasured || first.TxBps != 3000 || first.RxBps != 2000 || first.TxBytes != 750 || first.RxBytes != 500 {
		t.Fatalf("wrong bidirectional sample: %+v", first)
	}
	idle := m.sample(start.Add(3*time.Second), false)
	if !idle.NetworkMeasured || idle.TxBps != 0 || idle.RxBps != 0 || idle.TxBytes != 750 {
		t.Fatalf("idle interval lost totals or reused rates: %+v", idle)
	}
	traffic.ObserveNetworkBytes(100, false)
	last := m.sample(start.Add(3500*time.Millisecond), true)
	if last.RxBps != 1600 || last.RxBytes != 600 || last.TxBps != 0 {
		t.Fatalf("partial sample used wrong denominator: %+v", last)
	}
	if runtime.GOOS == "darwin" || runtime.GOOS == "linux" || runtime.GOOS == "windows" {
		if first.ResidentBytes <= 0 || first.RSSBytes <= 0 || first.CPUPercent < 0 {
			t.Fatalf("invalid process measurements: %+v", first)
		}
	}
}
