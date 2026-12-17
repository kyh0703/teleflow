package runlog

import (
	"encoding/json"
	"math"
	"path/filepath"
	"testing"
	"time"

	app "teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func appendPayload(t *testing.T, s *Store, runID, name string, data map[string]any) {
	t.Helper()
	e, ok := app.FromPayload(runID, name, data)
	if !ok {
		t.Fatalf("%s payload not stored: %v", name, data)
	}
	s.Append(e)
}

func poolPayload(seq int64, sample ports.PoolLoadSample) map[string]any {
	return map[string]any{"sequence": seq, "sample": sample}
}

func rtpPayload(seq, ts int64, sample rtpquality.Sample) map[string]any {
	return map[string]any{"sequence": seq, "timestamp": ts, "instanceId": "caller", "callId": "call-1", "rtpQuality": sample}
}

func TestSeriesDownsamplesPoolKeepingFirstAndFinalPoints(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	run := app.Run{ID: "load", Kind: "run", StartedAt: base, Outcome: "running"}
	s.Start(run)
	seq := int64(0)
	const samples = 1500
	for i := range samples {
		seq++
		appendPayload(t, s, run.ID, ports.EventPoolLoad, poolPayload(seq, ports.PoolLoadSample{PoolID: "big", ElapsedMS: int64(i) * 1000, TargetCPS: 10, Started: i, Final: i == samples-1}))
	}
	for i := range 3 {
		seq++
		appendPayload(t, s, run.ID, ports.EventPoolLoad, poolPayload(seq, ports.PoolLoadSample{PoolID: "small", ElapsedMS: int64(i)*1000 + 500, Final: i == 2}))
	}
	run.Outcome, run.FinishedAt = "completed", base+samples*1000
	s.Finish(run, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	series, err := s.Series(t.Context(), run.ID)
	if err != nil {
		t.Fatal(err)
	}
	var big, small []app.PoolPoint
	for i, p := range series.Pool {
		if i > 0 && p.ElapsedMS < series.Pool[i-1].ElapsedMS {
			t.Fatalf("pool points out of elapsed order at %d: %+v", i, series.Pool[i-1:i+1])
		}
		if p.PoolID == "big" {
			big = append(big, p)
		} else {
			small = append(small, p)
		}
	}
	if len(big) != 600 || len(small) != 3 {
		t.Fatalf("downsampled pools: big=%d small=%d", len(big), len(small))
	}
	if big[0].ElapsedMS != 0 || big[0].Final || !big[599].Final || big[599].ElapsedMS != (samples-1)*1000 || big[599].Started != samples-1 {
		t.Fatalf("lost first or final point: first=%+v last=%+v", big[0], big[599])
	}
	if !small[2].Final {
		t.Fatalf("short pool lost its final point: %+v", small)
	}
	if series.RTP == nil || len(series.RTP) != 0 {
		t.Fatalf("rtp must be empty, not null: %#v", series.RTP)
	}
	events, err := s.QueryEvents(t.Context(), run.ID, app.EventFilter{})
	if err != nil || len(events.Events) != 0 {
		t.Fatalf("series leaked into events: %d %v", len(events.Events), err)
	}
}

func TestSeriesBucketsRTPQualityOverRunTime(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	run := app.Run{ID: "media", Kind: "run", StartedAt: base, Outcome: "running"}
	s.Start(run)
	samples := []struct {
		at     int64
		sample rtpquality.Sample
	}{
		{1, rtpquality.Sample{Received: 90, Lost: 10, ExpectedForLoss: 100, JitterMS: new(float64(2)), MOS: new(float64(4))}},
		{5, rtpquality.Sample{Received: 50, ExpectedForLoss: 50, JitterMS: new(float64(4)), MOS: new(float64(3))}},
		{7, rtpquality.Sample{Received: 10, JitterMS: new(float64(6))}},
		{25, rtpquality.Sample{}},
		{2999, rtpquality.Sample{Received: 5, Lost: 5, ExpectedForLoss: 10, MOS: new(float64(4.2))}},
	}
	for i, sample := range samples {
		appendPayload(t, s, run.ID, ports.EventRTPQuality, rtpPayload(int64(i+1), base+sample.at, sample.sample))
	}
	run.Outcome, run.FinishedAt = "completed", base+2999
	s.Finish(run, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	series, err := s.Series(t.Context(), run.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(series.RTP) != 3 {
		t.Fatalf("empty buckets must be omitted, got %d: %+v", len(series.RTP), series.RTP)
	}
	first, silent, last := series.RTP[0], series.RTP[1], series.RTP[2]
	if first.At != base || first.Windows != 3 || first.Received != 150 || first.Lost != 10 {
		t.Fatalf("first bucket totals: %+v", first)
	}
	if first.LossPercent == nil || math.Abs(*first.LossPercent-10.0/150*100) > 1e-9 {
		t.Fatalf("loss percent must be lost/expected: %v", first.LossPercent)
	}
	if first.JitterMS == nil || *first.JitterMS != 4 || first.MOS == nil || *first.MOS != 3.5 || first.MinMOS == nil || *first.MinMOS != 3 {
		t.Fatalf("means must skip nil values: jitter=%v mos=%v min=%v", first.JitterMS, first.MOS, first.MinMOS)
	}
	if silent.At != base+20 || silent.Windows != 1 || silent.LossPercent != nil || silent.JitterMS != nil || silent.MOS != nil || silent.MinMOS != nil {
		t.Fatalf("bucket without expected packets: %+v", silent)
	}
	if last.At != base+2990 || last.LossPercent == nil || *last.LossPercent != 50 || *last.MinMOS != 4.2 {
		t.Fatalf("last bucket must stay within 300 buckets: %+v", last)
	}
	events, err := s.QueryEvents(t.Context(), run.ID, app.EventFilter{})
	if err != nil || len(events.Events) != 0 {
		t.Fatalf("series leaked into events: %d %v", len(events.Events), err)
	}
}

func TestSeriesOfRunWithoutSamplesIsEmpty(t *testing.T) {
	s := openTemp(t)
	finishedCallRun(t, s, "quiet", time.Now().UnixMilli(), nil, nil)
	series, err := s.Series(t.Context(), "quiet")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(series)
	if err != nil || string(encoded) != `{"pool":[],"rtp":[]}` {
		t.Fatalf("empty series: %s %v", encoded, err)
	}
	if _, err := s.Series(t.Context(), "missing"); err == nil {
		t.Fatal("unknown run returned series")
	}
}

func TestSeriesAreDroppedBeforeActionInfoButFinalPoolSurvives(t *testing.T) {
	s, err := open(filepath.Join(t.TempDir(), "logs.db"), make(chan time.Time))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.capacity = 4
	base := time.Now().UnixMilli()
	r := app.Run{ID: "r", Kind: "run", StartedAt: base, Outcome: "running"}
	s.Start(r)
	for i := range 2 {
		s.Append(app.Entry{RunID: "r", Event: app.Event{Sequence: int64(i + 1), Timestamp: base, Kind: "action", Source: "action", Level: "info", Message: "step"}})
	}
	appendPayload(t, s, "r", ports.EventRTPQuality, rtpPayload(3, base, rtpquality.Sample{Received: 1}))
	appendPayload(t, s, "r", ports.EventPoolLoad, poolPayload(4, ports.PoolLoadSample{
		PoolID: "p", ElapsedMS: 900, Final: true, Planned: 6, Started: 3, Succeeded: 1, Failed: 1, TimedOut: 1, NotStarted: 3,
		LoadMeasured: true, Invites: 3, Answered: 1, Codes: map[int]int{486: 1, 200: 1}, StopReason: "maxFailures",
		NetworkMeasured: true, TxBps: 8240, RxBytes: 88, ResidentBytes: 40000000,
		TargetCPS: 30, TargetConcurrency: 2, MaxCPS: 1000, MaxConcurrency: 6,
	}))
	appendPayload(t, s, "r", ports.EventPoolLoad, poolPayload(5, ports.PoolLoadSample{PoolID: "p", ElapsedMS: 1000}))
	appendPayload(t, s, "r", ports.EventRTPQuality, rtpPayload(6, base, rtpquality.Sample{Received: 2}))
	r.Outcome = "completed"
	s.Finish(r, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	events, err := s.QueryEvents(t.Context(), "r", app.EventFilter{Levels: []string{"info"}})
	if err != nil || len(events.Events) != 2 {
		t.Fatalf("action info must survive series pressure: %+v %v", events, err)
	}
	series, err := s.Series(t.Context(), "r")
	if err != nil {
		t.Fatal(err)
	}
	if len(series.Pool) != 1 || !series.Pool[0].Final || len(series.RTP) != 0 {
		t.Fatalf("only the final pool sample must survive: %+v", series)
	}
	p := series.Pool[0]
	if p.Telemetry == nil || p.Telemetry.Invites != 3 || p.Telemetry.Codes[486] != 1 || p.Telemetry.StopReason != "maxFailures" {
		t.Fatalf("lost wire measurements: %+v", p.Telemetry)
	}
	if !p.Telemetry.NetworkMeasured || p.Telemetry.TxBps != 8240 || p.Telemetry.RxBytes != 88 || p.Telemetry.ResidentBytes != 40000000 {
		t.Fatalf("lost generator sample: %+v", p.Telemetry)
	}
	if p.TargetCPS != 30 || p.TargetConcurrency != 2 || p.MaxCPS != 1000 || p.MaxConcurrency != 6 {
		t.Fatalf("wrong final pool limits: %+v", p)
	}
	for _, count := range []struct {
		got  *int
		want int
	}{{p.Planned, 6}, {p.Succeeded, 1}, {p.TimedOut, 1}, {p.Canceled, 0}, {p.NotStarted, 3}} {
		if count.got == nil || *count.got != count.want {
			t.Fatalf("pool history did not preserve final outcomes: %+v", p)
		}
	}
	run, err := s.GetRun(t.Context(), "r")
	if err != nil || run.Dropped != 3 || run.DroppedProtected != 0 {
		t.Fatalf("dropped series not counted: %+v %v", run, err)
	}
}

func TestRTPTrendsYieldToFinalQualityUnderPressure(t *testing.T) {
	s, err := open(filepath.Join(t.TempDir(), "logs.db"), make(chan time.Time))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	s.capacity = 3
	base := time.Now().UnixMilli()
	s.Start(app.Run{ID: "r", Kind: "run", StartedAt: base, Outcome: "running"})
	for i := range 4 {
		data := map[string]any{"sipCallId": "wire", "timestamp": base + int64(i), "rtpStartedAt": base, "instanceId": "receiver"}
		if i == 2 {
			data["rtpQuality"] = rtpquality.Sample{Received: 20}
			appendPayload(t, s, "r", ports.EventRTPQuality, data)
		} else {
			data["rtpTrend"] = rtpquality.Sample{Received: 10}
			appendPayload(t, s, "r", ports.EventRTPTrend, data)
		}
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	series, err := s.Series(t.Context(), "r")
	if err != nil || len(series.RTP) != 1 || series.RTP[0].Received != 20 || series.RTP[0].Windows != 1 {
		t.Fatalf("final quality lost or inflated by trends: %+v %v", series.RTP, err)
	}
}

func TestRetentionAndDeleteCascadeToSeries(t *testing.T) {
	s := openTemp(t)
	now := time.Now()
	for _, id := range []string{"old", "kept"} {
		run := app.Run{ID: id, Kind: "run", StartedAt: now.Add(-40 * 24 * time.Hour).UnixMilli(), Outcome: "running"}
		if id == "kept" {
			run.StartedAt = now.UnixMilli()
		}
		s.Start(run)
		appendPayload(t, s, id, ports.EventPoolLoad, poolPayload(1, ports.PoolLoadSample{PoolID: "p", Final: true}))
		appendPayload(t, s, id, ports.EventRTPQuality, rtpPayload(2, run.StartedAt, rtpquality.Sample{Received: 1}))
		run.Outcome, run.FinishedAt = "completed", run.StartedAt+1
		s.Finish(run, nil)
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	count := func(id string) int {
		t.Helper()
		var n int
		if err := s.db.QueryRow(`SELECT count(*) FROM series WHERE run_id=?`, id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if count("old") != 0 {
		t.Fatalf("age retention left series of a deleted run: %d", count("old"))
	}
	if count("kept") != 2 {
		t.Fatalf("kept run lost series: %d", count("kept"))
	}
	if err := s.Delete(t.Context(), "kept"); err != nil {
		t.Fatal(err)
	}
	if count("kept") != 0 {
		t.Fatalf("delete left series: %d", count("kept"))
	}
}
