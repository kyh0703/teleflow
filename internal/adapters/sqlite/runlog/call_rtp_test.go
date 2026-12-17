package runlog

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"
	app "teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

func TestCallRTPScopesSnapshotsToWireCallAndRun(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	run := app.Run{ID: "r", Kind: "run", StartedAt: base, Outcome: "running"}
	s.Start(run)
	s.Start(app.Run{ID: "other", Kind: "run", StartedAt: base, Outcome: "running"})
	appendPayload(t, s, "r", ports.EventRTPTrend, map[string]any{
		"timestamp": base + 500, "rtpStartedAt": base, "instanceId": "a", "sipCallId": "Wire@host", "callId": "logical",
		"rtpTrend": rtpquality.Sample{Received: 19, Lost: 2, ExpectedForLoss: 20, JitterMS: new(1.25)},
	})
	appendPayload(t, s, "r", ports.EventRTPTrend, map[string]any{
		"timestamp": base + 250, "rtpStartedAt": base + 10, "instanceId": "b", "sipCallId": "Wire@host",
		"rtpTrend": rtpquality.Sample{Received: 1},
	})
	appendPayload(t, s, "r", ports.EventRTPQuality, map[string]any{
		"timestamp": base + 500, "rtpStartedAt": base, "instanceId": "a", "sipCallId": "Wire@host", "callId": "logical",
		"rtpQuality": rtpquality.Sample{Received: 22, ExpectedForLoss: 22, JitterMS: new(0.0), MOS: new(4.1)},
	})
	for _, scope := range []struct{ run, wire string }{{"other", "Wire@host"}, {"r", "wire@host"}, {"r", ""}} {
		appendPayload(t, s, scope.run, ports.EventRTPQuality, map[string]any{
			"timestamp": base + 500, "instanceId": "a", "callId": "Wire@host", "sipCallId": scope.wire,
			"rtpQuality": rtpquality.Sample{Received: 5},
		})
	}
	run.Outcome, run.FinishedAt = "completed", base+1000
	s.Finish(run, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	points, err := s.CallRTP(t.Context(), "r", "Wire@host")
	if err != nil {
		t.Fatal(err)
	}
	want := []app.CallRTPPoint{
		{At: base + 250, StartedAt: base + 10, InstanceID: "b", Received: 1},
		{At: base + 500, StartedAt: base, InstanceID: "a", Received: 19, Lost: 2, LossPercent: new(10.0), JitterMS: new(1.25)},
		{At: base + 500, StartedAt: base, InstanceID: "a", Received: 22, LossPercent: new(0.0), JitterMS: new(0.0), MOS: new(4.1), Final: true},
	}
	if !reflect.DeepEqual(points, want) {
		t.Fatalf("unexpected snapshots: %+v", points)
	}
	empty, err := s.CallRTP(t.Context(), "r", "logical")
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("logical ID returned wire snapshots: %+v %v", empty, err)
	}
	series, err := s.Series(t.Context(), "r")
	if err != nil || len(series.RTP) != 1 || series.RTP[0].Windows != 3 || series.RTP[0].Received != 32 || series.RTP[0].Lost != 0 {
		t.Fatalf("run totals must count only final windows: %+v %v", series.RTP, err)
	}
	got, err := s.GetRun(t.Context(), "r")
	if err != nil || got.EventCount != 0 {
		t.Fatalf("RTP series counted as events: %+v %v", got, err)
	}
}

func TestCallRTPRejectsBlankScopeAndHonorsCancellation(t *testing.T) {
	s := openTemp(t)
	for _, scope := range []struct{ run, wire string }{{"", "wire"}, {"r", ""}, {" \t", "wire"}, {"r", " \t"}} {
		if _, err := s.CallRTP(t.Context(), scope.run, scope.wire); err == nil {
			t.Fatalf("accepted blank scope: %+v", scope)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := s.CallRTP(ctx, "r", "wire"); !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestCallRTPBoundsEachReceiverKeepingExactEndpoints(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	s.Start(app.Run{ID: "r", Kind: "run", StartedAt: base, Outcome: "running"})
	for _, receiver := range []struct {
		id string
		n  int
	}{{"a", 612}, {"b", 3}} {
		for i := 1; i <= receiver.n; i++ {
			data := map[string]any{"timestamp": base + int64(i)*250, "rtpStartedAt": base, "instanceId": receiver.id, "sipCallId": "wire"}
			if i == receiver.n {
				data["rtpQuality"] = rtpquality.Sample{Received: i}
				appendPayload(t, s, "r", ports.EventRTPQuality, data)
			} else {
				sample := rtpquality.Sample{Received: i, ExpectedForLoss: i, JitterMS: new(1.0), MOS: new(4.0)}
				switch i {
				case 2:
					sample.ExpectedForLoss, sample.Lost = 4, 2
				case 3:
					sample.JitterMS = new(83.0)
				case 5:
					sample.MOS = new(1.3)
				}
				data["rtpTrend"] = sample
				appendPayload(t, s, "r", ports.EventRTPTrend, data)
			}
		}
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	points, err := s.CallRTP(t.Context(), "r", "wire")
	if err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	var last int64
	var loss, jitter, mos bool
	for _, p := range points {
		counts[p.InstanceID]++
		if p.InstanceID == "a" {
			loss = loss || p.Received == 2 && p.LossPercent != nil && *p.LossPercent == 50
			jitter = jitter || p.Received == 3 && p.JitterMS != nil && *p.JitterMS == 83
			mos = mos || p.Received == 5 && p.MOS != nil && *p.MOS == 1.3
		}
		if p.At < last || p.At != base+int64(p.Received)*250 || p.StartedAt != base {
			t.Fatalf("altered or out-of-order snapshot: %+v after %d", p, last)
		}
		if counts[p.InstanceID] == 1 && p.Received != 1 {
			t.Fatalf("lost first point: %+v", p)
		}
		last = p.At
	}
	if !loss || !jitter || !mos {
		t.Fatalf("missed brief impairment: loss=%t jitter=%t MOS=%t", loss, jitter, mos)
	}
	if counts["a"] != 300 || counts["b"] != 3 {
		t.Fatalf("receiver counts: %v", counts)
	}
	if !points[len(points)-1].Final || points[len(points)-1].Received != 612 {
		t.Fatalf("lost last point: %+v", points[len(points)-1])
	}
}

func TestCallRTPReadsPreTrendDatabase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	db, err := sql.Open(sqliteshim.ShimName, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, migration := range migrations[:7] {
		if _, err := db.Exec(migration); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`CREATE TABLE schema_version(version INTEGER NOT NULL);
		INSERT INTO schema_version VALUES(7);
		INSERT INTO runs(id,kind,started_at,outcome,pinned) VALUES('legacy','run',100,'completed',1);
		INSERT INTO series(run_id,kind,ts,instance_id,sip_call_id,received,lost,expected) VALUES('legacy','rtp',125,'a','wire',1,0,0)`); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	points, err := s.CallRTP(t.Context(), "legacy", "wire")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(points)
	if err != nil || string(encoded) != `[{"at":125,"startedAt":0,"instanceId":"a","received":1,"lost":0,"lossPercent":null,"jitterMs":null,"mos":null,"final":true}]` {
		t.Fatalf("legacy point: %s %v", encoded, err)
	}
}
