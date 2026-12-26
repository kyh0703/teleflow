package execution

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	logs "teleflow/internal/adapters/sqlite/runlog"
	app "teleflow/internal/app/runlog"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
	"teleflow/internal/version"
)

func TestUnlicensedRunDoesNotPersistLogs(t *testing.T) {
	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Cleanup(func() { version.LicensePublicKey, version.ReleaseDate = key, date })
	version.LicensePublicKey = ""
	version.ReleaseDate = "2026-12-12"

	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{start: func(id string) error {
		t.Errorf("denied execution reached the SIP runner for %q", id)
		return nil
	}}
	service := NewService(runner)
	service.SetLogSink(store)
	err = service.StartScenario("lab", nil)
	if err == nil || !strings.Contains(err.Error(), "TeleFlow Pro license") {
		t.Errorf("start returned %v, want a Pro license error", err)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	page, err := store.ListRuns(t.Context(), app.RunFilter{ScenarioID: "lab"})
	if err != nil || len(page.Runs) != 0 {
		t.Fatalf("denied execution wrote logs: %+v (%v)", page.Runs, err)
	}
}

func TestFailedSIPVerdictMarksLogRunFailed(t *testing.T) {
	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{}
	service := NewService(runner)
	service.SetLogSink(store)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	result, err := service.RunTest("s", []string{"INVITE=486"}, "")
	if err != nil || result.Passed {
		t.Fatalf("expected failed SIP verdict: %+v %v", result, err)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := store.ListRuns(t.Context(), app.RunFilter{Outcome: "failed"})
	if err != nil || len(p.Runs) != 1 {
		t.Fatalf("failed run not discoverable: %+v %v", p, err)
	}
}

func TestMonitoredTestOutcomeLinksItsLogRun(t *testing.T) {
	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{}
	service := NewService(runner)
	service.SetLogSink(store)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	outcome, err := service.RunMonitoredTest("s", []string{"INVITE=200"}, "", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := store.ListRuns(t.Context(), app.RunFilter{ScenarioID: "s"})
	if err != nil || len(p.Runs) != 1 {
		t.Fatalf("runs: %+v %v", p, err)
	}
	if outcome.LogRunID == "" || outcome.LogRunID != p.Runs[0].ID {
		t.Fatalf("outcome log run %q, stored %q", outcome.LogRunID, p.Runs[0].ID)
	}
}

func TestRecordingSurvivesRunAndReopen(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "logs.db")
	store, err := logs.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if store != nil {
			_ = store.Close()
		}
	}()
	audio := filepath.Join(dir, "recordings", "call-1234.wav")
	if err := os.Mkdir(filepath.Dir(audio), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(audio, []byte("RIFF\x28\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x02\x00\x40\x1f\x00\x00\x00\x7d\x00\x00\x04\x00\x10\x00data\x04\x00\x00\x00\x01\x00\x02\x00"), 0600); err != nil {
		t.Fatal(err)
	}
	runner := &testRunner{}
	service := NewService(runner)
	service.SetLogSink(store)
	start := time.Now().UnixMilli()
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		runner.emitter.Emit(ports.EventRTPTraffic, map[string]any{
			"instanceId": "phone", "instanceLabel": "4000", "sipCallId": "wire",
			"recordingStartedAt": start, "recordingPath": audio, "recording": "ready", "final": true,
		})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	if err := service.StartScenario("saved", nil); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = logs.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	runs, err := store.ListRuns(t.Context(), app.RunFilter{})
	if err != nil || len(runs.Runs) != 1 {
		t.Fatalf("runs: %+v %v", runs, err)
	}
	detail, err := store.GetRunDetail(t.Context(), runs.Runs[0].ID)
	if err != nil || len(detail.Recordings) != 1 {
		t.Fatalf("recordings: %+v %v", detail.Recordings, err)
	}
	rec := detail.Recordings[0]
	if rec.StartedAt != start || rec.InstanceID != "phone" || rec.InstanceLabel != "4000" || rec.SIPCallID != "wire" || rec.Path != audio || rec.ID == "" {
		t.Fatalf("wrong recording: %+v", rec)
	}
}

func TestInspectorStoresFinalMediaWithoutAddingSIPMessages(t *testing.T) {
	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{}
	service := NewService(runner)
	service.SetLogSink(store)
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		for _, final := range []bool{false, true} {
			runner.emitter.Emit(ports.EventRTPTraffic, map[string]any{
				"instanceId": "caller", "sipCallId": "wire", "timestamp": time.Now().UnixMilli(),
				"recordingPath": "private.wav", "sent": uint64(42), "received": uint64(39), "final": final,
				"media": map[string]any{"rxAddr": "192.0.2.1:4000", "txAddr": "192.0.2.2:8000", "rxPT": 0},
			})
		}
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	if err := service.StartScenario("diagnostic", nil); err != nil {
		t.Fatal(err)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	page, err := store.ListRuns(t.Context(), app.RunFilter{})
	if err != nil || len(page.Runs) != 1 {
		t.Fatalf("runs: %+v %v", page, err)
	}
	run := page.Runs[0]
	wire, err := store.QueryEvents(t.Context(), run.ID, app.EventFilter{SIPOnly: true})
	if err != nil || len(wire.Events) != 0 {
		t.Fatalf("added non-wire events: %+v %v", wire, err)
	}
	events, err := store.QueryEvents(t.Context(), run.ID, app.EventFilter{SIPOnly: true, IncludeAudio: true, SIPCallID: "wire"})
	if err != nil || len(events.Events) != 1 {
		t.Fatalf("inspector: %+v %v", events, err)
	}
	media := events.Events[0].RTPDiagnostics
	if media == nil || media.Sent != 42 || media.Received != 39 || media.Media["rxPT"] != float64(0) || media.Media["rxAddr"] != "192.0.2.1:4000" || media.Media["txAddr"] != "192.0.2.2:8000" {
		t.Fatalf("media summary: %+v", media)
	}
}

func TestServicePersistsSeriesOutsideEvents(t *testing.T) {
	store, err := logs.Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	runner := &testRunner{}
	service := NewService(runner)
	service.SetLogSink(store)
	var liveRun any
	service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
		if name == ports.EventRTPTraffic {
			liveRun = data["logRunId"]
		}
	}))
	runner.start = func(id string) error {
		runner.emitter.Emit(EventStarted, map[string]any{"scenarioId": id})
		runner.emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", TargetCPS: 5}})
		runner.emitter.Emit(ports.EventRTPTraffic, map[string]any{
			"instanceId": "caller", "sipCallId": "wire", "timestamp": int64(1100), "sent": uint64(4), "received": uint64(0),
		})
		runner.emitter.Emit(ports.EventRTPTrend, map[string]any{
			"instanceId": "caller", "callId": "call", "sipCallId": "wire", "timestamp": int64(1250), "rtpStartedAt": int64(1000),
			"rtpTrend": rtpquality.Sample{Received: 9, Lost: 1, ExpectedForLoss: 10},
		})
		runner.emitter.Emit(EventRTPQuality, map[string]any{
			"instanceId": "caller", "callId": "call", "sipCallId": "wire", "timestamp": int64(2000), "rtpStartedAt": int64(1000),
			"rtpQuality": rtpquality.Sample{Received: 98, Lost: 2, ExpectedForLoss: 100, MOS: new(4.1)},
		})
		runner.emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", ElapsedMS: 1000, TargetCPS: 5, Started: 5, Final: true}})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	result, err := service.RunTest("s", []string{"INVITE=200"}, "")
	if err != nil {
		t.Fatal(err)
	}
	if rtp := result.Metrics.RTP; rtp.Windows != 1 || rtp.Received != 98 || rtp.Lost != 2 {
		t.Fatalf("progress counted as another measurement: %+v", rtp)
	}
	if err := store.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := store.ListRuns(t.Context(), app.RunFilter{})
	if err != nil || len(p.Runs) != 1 {
		t.Fatalf("runs: %+v %v", p, err)
	}
	if liveRun != p.Runs[0].ID {
		t.Fatalf("live RTP was not scoped to the running scenario: %v", liveRun)
	}
	points, err := store.CallRTP(t.Context(), p.Runs[0].ID, "wire")
	if err != nil || len(points) != 2 || points[0].Received != 9 || points[0].Final || points[1].Received != 98 || !points[1].Final {
		t.Fatalf("missing call snapshots: %+v %v", points, err)
	}
	series, err := store.Series(t.Context(), p.Runs[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(series.Pool) != 2 || !series.Pool[1].Final || series.Pool[1].Started != 5 || len(series.RTP) != 1 || series.RTP[0].Lost != 2 || *series.RTP[0].MOS != 4.1 {
		t.Fatalf("series not persisted: %+v", series)
	}
	events, err := store.QueryEvents(t.Context(), p.Runs[0].ID, app.EventFilter{})
	if err != nil {
		t.Fatal(err)
	}
	for _, e := range events.Events {
		if e.Kind != "lifecycle" {
			t.Fatalf("series leaked into events: %+v", e)
		}
	}
}
