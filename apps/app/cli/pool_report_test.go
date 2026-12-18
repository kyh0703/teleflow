package main

import (
	"bytes"
	"encoding/json"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	appexecution "teleflow/internal/app/execution"
	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type poolReportCounts struct {
	PoolID     string `json:"poolId"`
	Planned    int    `json:"planned"`
	Started    int    `json:"started"`
	Succeeded  int    `json:"succeeded"`
	Failed     int    `json:"failed"`
	TimedOut   int    `json:"timedOut"`
	Canceled   int    `json:"canceled"`
	NotStarted int    `json:"notStarted"`
}

type poolReportVerdict struct {
	Result    string `json:"result"`
	Execution string `json:"execution"`
	Metrics   struct {
		Pools []poolReportCounts `json:"pools"`
	} `json:"metrics"`
}

func TestRunPoolReportIncludesStoppedOutcomesWithoutLogDB(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pools.json")
	runner := &fakeRunner{start: func(r *fakeRunner, id string) error {
		r.emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{
			PoolID: "trunk-load", Planned: 22, Started: 17, Succeeded: 8, Failed: 4,
			TimedOut: 3, Canceled: 2, NotStarted: 5, Final: true,
		}})
		r.emit(appexecution.EventStopped, map[string]any{"scenarioId": id})
		return nil
	}}
	var out, stderr bytes.Buffer
	code := runScenarioWithRunner(runner, runOptions{
		scenarioID: "lab", out: &out, errOut: &stderr, test: testOptions{jsonPath: path},
	})
	if code != exitFailure || stderr.Len() != 0 {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
	}
	if !strings.Contains(out.String(), "Pool trunk-load: 22 planned, 17 started, 8 succeeded, 4 failed, 3 timed out, 2 canceled, 5 not started") {
		t.Errorf("pool outcome counts missing from summary: %q", out.String())
	}
	var verdict poolReportVerdict
	if err := json.Unmarshal(readReportFixture(t, path), &verdict); err != nil {
		t.Fatal(err)
	}
	want := []poolReportCounts{{PoolID: "trunk-load", Planned: 22, Started: 17, Succeeded: 8, Failed: 4, TimedOut: 3, Canceled: 2, NotStarted: 5}}
	if verdict.Result != "FAIL" || verdict.Execution != "stopped" || !slices.Equal(verdict.Metrics.Pools, want) {
		t.Errorf("incorrect stopped verdict or counts: %+v", verdict)
	}
}

func TestRunPoolReportOrdersLatestFinalSamples(t *testing.T) {
	runner := &fakeRunner{start: func(r *fakeRunner, id string) error {
		for _, sample := range []any{
			ports.PoolLoadSample{PoolID: "zulu", Planned: 12, Started: 12, Succeeded: 12, ElapsedMS: 4000, Final: true},
			ports.PoolLoadSample{PoolID: "alpha", Planned: 2, Started: 2, Succeeded: 2, Final: true},
			ports.PoolLoadSample{PoolID: "zulu", Planned: 9, Started: 9, Succeeded: 6, Failed: 2, TimedOut: 1, ElapsedMS: 3000, Final: true},
			ports.PoolLoadSample{PoolID: "zulu", Planned: 12, Started: 1, Active: 1},
			ports.PoolLoadSample{PoolID: "pending", Planned: 4, Started: 1, Active: 1},
			ports.PoolLoadSample{PoolID: "zulu", Started: 16, Failed: 8, Final: true},
			map[string]any{"poolId": "legacy", "started": 6, "failed": 3, "final": true},
		} {
			r.emit(ports.EventPoolLoad, map[string]any{"sample": sample})
		}
		r.emit(ports.EventRTPQuality, map[string]any{"rtpQuality": rtpquality.Sample{Received: 96, Lost: 4, ExpectedForLoss: 100}})
		r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}}
	var out, stderr bytes.Buffer
	code := runScenarioWithRunner(runner, runOptions{
		scenarioID: "lab", logDBPath: filepath.Join(t.TempDir(), "runs.db"), out: &out, errOut: &stderr, jsonOutput: true,
		test: testOptions{gates: []sipcheck.Gate{{Metric: "loss", Operator: "<=", Limit: 5}}},
	})
	if code != exitSuccess || stderr.Len() != 0 {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
	}
	var event struct {
		Event string            `json:"event"`
		Data  poolReportVerdict `json:"data"`
	}
	dec := json.NewDecoder(&out)
	for dec.More() {
		if err := dec.Decode(&event); err != nil {
			t.Fatal(err)
		}
	}
	want := []poolReportCounts{
		{PoolID: "alpha", Planned: 2, Started: 2, Succeeded: 2},
		{PoolID: "zulu", Planned: 9, Started: 9, Succeeded: 6, Failed: 2, TimedOut: 1},
	}
	if event.Event != "scenario:verdict" || event.Data.Result != "PASS" || event.Data.Execution != "completed" || !slices.Equal(event.Data.Metrics.Pools, want) {
		t.Errorf("expected passing verdict with sorted latest, final samples: %+v", event)
	}
}
