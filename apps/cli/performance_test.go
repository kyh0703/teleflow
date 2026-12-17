package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	sqlite "teleflow/internal/adapters/sqlite/scenario"
	"teleflow/internal/core/execution/ports"
)

func TestPerformanceFlags(t *testing.T) {
	cfg, err := parseCommand([]string{"run", "--scenario", "PBX 부하시험", "--cps=50", "--max-call", "10000", "--concurrency", "500", "--duration", "30m", "--hold-time", "10s", "--live"})
	if err != nil || cfg.scenarioName != "PBX 부하시험" || cfg.load != (loadOptions{cps: 50, maxCall: 10000, concurrency: 500, duration: 30 * time.Minute, holdTime: 10 * time.Second, live: true}) {
		t.Fatalf("wrong command: %+v %v", cfg, err)
	}
	for _, args := range []string{"run id --scenario x", "run --scenario=", "run id --cps 0", "run id --cps=1001", "run id --max-call 100001", "run id --concurrency 1001", "run id --duration 25h", "run id --duration 1.5s", "run id --hold-time 0s", "run id --hold-time 10us", "run id --cps 3 --cps 4", "list --live", "run --suite a --output-dir b --live", "run id --live --json", "run --bundle a --output-dir b --scenario lab"} {
		if _, err := parseCommand(strings.Fields(args)); err == nil {
			t.Errorf("accepted %q", args)
		}
	}
}

func TestLongCallProgressKeepsBothLegsAndFinalCounters(t *testing.T) {
	path := filepath.Join(t.TempDir(), "rtp.ndjson")
	writer, err := openProgress(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"caller-private", "receiver-private"} {
		for _, n := range []int{1, 2, 3} {
			writer.record(ports.EventRTPTraffic, map[string]any{"instanceId": id, "received": n, "final": n == 3}, "")
		}
	}
	if err := writer.close(); err != nil {
		t.Fatal(err)
	}
	data := readReportFixture(t, path)
	if bytes.Contains(data, []byte("private")) || bytes.Count(data, []byte(`"received":3`)) != 2 || bytes.Count(data, []byte(`"received":1`)) != 2 || bytes.Contains(data, []byte(`"received":2`)) {
		t.Fatalf("unexpected per-leg progress: %s", data)
	}
}

func TestNamedPerformanceRunAndProgress(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	path := "scenarios.db"
	repo, err := sqlite.NewRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	const flow = `{"nodes":[{"id":"pool","type":"trunkPool","data":{"pbxHost":"127.0.0.1","useCustomLocalEndpoint":true,"localIp":"127.0.0.1","cps":1,"maxCall":99,"concurrencyCall":1}},{"id":"hold","type":"event","data":{"event":"Timeout","timeout":10}}],"edges":[{"source":"pool","target":"hold"}]}`
	scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "PBX Lab", flow)
	if err != nil {
		t.Fatal(err)
	}
	report, progress := filepath.Join(dir, "result.json"), filepath.Join(dir, "samples.ndjson")
	var out, stderr bytes.Buffer
	cmd := newCLI(&out, &stderr)
	args := []string{"run", "--scenario", "PBX Lab", "--db", path, "--cps", "50", "--max-call", "2", "--concurrency", "2", "--progress", progress, "--report-json", report, "--timeout", "3s", "--no-log-db"}
	if code := cmd.execute(args); code != 0 {
		t.Fatalf("exit %d: %s %s", code, out.String(), stderr.String())
	}
	var result poolReportVerdict
	if err := json.Unmarshal(readReportFixture(t, report), &result); err != nil || len(result.Metrics.Pools) != 1 || result.Metrics.Pools[0].Succeeded != 2 {
		t.Fatalf("missing real pool counters: %+v %v", result, err)
	}
	data := readReportFixture(t, progress)
	lines := bytes.Split(bytes.TrimSpace(data), []byte("\n"))
	var last struct {
		Pool *ports.PoolLoadSample `json:"pool"`
	}
	if err := json.Unmarshal(lines[len(lines)-1], &last); err != nil || last.Pool == nil || !last.Pool.Final || last.Pool.TargetCPS != 50 || last.Pool.Planned != 2 {
		t.Fatalf("missing final sample: %s", data)
	}
	if original, err := repo.LoadScenario(t.Context(), scenario.ID); err != nil || original.FlowData != flow {
		t.Fatal("modified the saved scenario")
	}
	if code := cmd.execute(args); code == 0 || !bytes.Equal(readReportFixture(t, progress), data) {
		t.Fatal("replaced existing progress file")
	}
	if _, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "PBX Lab", flow); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"PBX Lab", "PBX"} {
		stderr.Reset()
		if code := cmd.execute([]string{"run", "--scenario", name, "--db", path, "--timeout", "1s"}); code == 0 || !strings.Contains(stderr.String(), "scenario") {
			t.Fatalf("selected non-unique name: %q %s", name, stderr.String())
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "workspaces.json"), []byte(`{"nextId":"default","workspaces":[{"id":"default","name":"Main","production":true}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	stderr.Reset()
	if code := cmd.execute([]string{"run", scenario.ID, "--db", path, "--max-call", "2", "--timeout", "1s"}); code == 0 || !strings.Contains(stderr.String(), "production") {
		t.Fatalf("missing production guard: %s", stderr.String())
	}
}
