package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/emiago/sipgo/sip"
	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	appexecution "teleflow/internal/app/execution"
	executionports "teleflow/internal/core/execution/ports"
	scenariodomain "teleflow/internal/core/scenario/domain"
	"teleflow/internal/version"
)

func setTestProBuild(t *testing.T) {
	t.Helper()
	key, date := version.LicensePublicKey, version.ReleaseDate
	t.Cleanup(func() { version.LicensePublicKey, version.ReleaseDate = key, date })
	version.LicensePublicKey = "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo"
	version.ReleaseDate = "2026-12-12"
}

func TestProRunWithoutLicenseLeavesDataUntouched(t *testing.T) {
	setTestProBuild(t)
	dir := t.TempDir()
	t.Setenv("TELEFLOW_LICENSE_FILE", filepath.Join(dir, "missing.tfl"))

	var stdout, stderr bytes.Buffer
	cli := newCLI(&stdout, &stderr)
	cli.defaultDBPath = func() (string, error) {
		return "", errors.New("a denied run must not resolve the default database")
	}
	if code := cli.execute([]string{"run", "lab"}); code != exitFailure || !strings.Contains(stderr.String(), "TeleFlow Pro license") {
		t.Errorf("run returned %d without a license error: %s", code, stderr.String())
	}

	stderr.Reset()
	dbPath := filepath.Join(dir, "scenario.db")
	if code := cli.execute([]string{"run", "lab", "--db", dbPath}); code != exitFailure || !strings.Contains(stderr.String(), "TeleFlow Pro license") {
		t.Errorf("run with explicit paths returned %d without a license error: %s", code, stderr.String())
	}
	files, err := os.ReadDir(dir)
	if err != nil || len(files) != 0 {
		t.Fatalf("denied run wrote data: %v (%v)", files, err)
	}

	if code := cli.execute([]string{"--help"}); code != exitSuccess {
		t.Fatalf("license denial also blocked help: %d", code)
	}
}

func TestParseCommandListFlags(t *testing.T) {
	cfg, err := parseCommand([]string{"list", "--json", "--db", "/tmp/scenarios.db"})
	if err != nil {
		t.Fatalf("parseCommand failed: %v", err)
	}

	if cfg.name != "list" {
		t.Fatalf("expected list command, got %q", cfg.name)
	}
	if !cfg.jsonOutput {
		t.Fatal("expected json output")
	}
	if cfg.dbPath != "/tmp/scenarios.db" {
		t.Fatalf("expected db path, got %q", cfg.dbPath)
	}
}

func TestParseCommandRunFlagsAroundScenarioID(t *testing.T) {
	cfg, err := parseCommand([]string{"run", "--db=/tmp/scenarios.db", "scenario-1", "--json", "--timeout", "30s"})
	if err != nil {
		t.Fatalf("parseCommand failed: %v", err)
	}

	if cfg.name != "run" {
		t.Fatalf("expected run command, got %q", cfg.name)
	}
	if cfg.scenarioID != "scenario-1" {
		t.Fatalf("expected scenario id, got %q", cfg.scenarioID)
	}
	if !cfg.jsonOutput {
		t.Fatal("expected json output")
	}
	if cfg.dbPath != "/tmp/scenarios.db" {
		t.Fatalf("expected db path, got %q", cfg.dbPath)
	}
	if !cfg.timeoutSet || cfg.timeout != 30*time.Second {
		t.Fatalf("expected 30s timeout, got set=%v timeout=%v", cfg.timeoutSet, cfg.timeout)
	}
}

func TestParseCommandUsageErrors(t *testing.T) {
	tests := [][]string{
		{},
		{"missing"},
		{"list", "extra"},
		{"list", "--timeout", "1s"},
		{"run"},
		{"run", "one", "two"},
		{"run", "one", "--timeout", "0s"},
		{"run", "one", "--timeout", "-1s"},
	}

	for _, args := range tests {
		t.Run(strings.Join(args, " "), func(t *testing.T) {
			if _, err := parseCommand(args); err == nil {
				t.Fatal("expected parse error")
			}
		})
	}
}

func TestExecuteListJSONUsesRepository(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "scenarios.db")
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		t.Fatalf("NewRepository failed: %v", err)
	}
	scn, err := repo.CreateScenario(context.Background(), "default", "Saved Scenario")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	if err := repo.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}

	var out bytes.Buffer
	var errOut bytes.Buffer
	code := newCLI(&out, &errOut).execute([]string{"list", "--json", "--db", dbPath})
	if code != exitSuccess {
		t.Fatalf("expected exit 0, got %d stderr=%s", code, errOut.String())
	}

	var items []scenariodomain.ScenarioListItem
	if err := json.Unmarshal(out.Bytes(), &items); err != nil {
		t.Fatalf("failed to decode list JSON: %v; output=%s", err, out.String())
	}
	if len(items) != 1 {
		t.Fatalf("expected 1 scenario, got %d", len(items))
	}
	if items[0].ID != scn.ID || items[0].Name != "Saved Scenario" {
		t.Fatalf("unexpected list item: %#v", items[0])
	}
}

func TestRegisterProfileExecuteRunRejectsLegacyInlineSecrets(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy.db")
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	scn, err := repo.CreateScenario(context.Background(), "default", "Legacy")
	if err != nil {
		t.Fatal(err)
	}
	flow := `{"nodes":[{"id":"p","type":"phone","data":{"registerAuth":true,"authId":"alice","authPassword":"secret"}}]}`
	if err := repo.SaveScenario(context.Background(), scn.ID, flow); err != nil {
		t.Fatal(err)
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	var out, errOut bytes.Buffer
	code := newCLI(&out, &errOut).execute([]string{"run", scn.ID, "--db", dbPath, "--no-log-db"})
	if code != exitFailure || !strings.Contains(errOut.String(), "register_profile_migration_required") {
		t.Fatalf("run code=%d stderr=%q stdout=%q", code, errOut.String(), out.String())
	}
	if strings.Contains(errOut.String(), "secret") {
		t.Fatalf("CLI error exposed credential: %s", errOut.String())
	}
}
func TestExecuteRunCompletesSavedScenario(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "scenarios.db")
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		t.Fatalf("NewRepository failed: %v", err)
	}
	scn, err := repo.CreateScenario(context.Background(), "default", "Runnable Scenario")
	if err != nil {
		t.Fatalf("CreateScenario failed: %v", err)
	}
	flowData := `{"nodes":[{"id":"inst-1","type":"sipInstance","data":{"label":"One","dn":"100","register":false}}],"edges":[]}`
	if err := repo.SaveScenario(context.Background(), scn.ID, flowData); err != nil {
		t.Fatalf("SaveScenario failed: %v", err)
	}
	if err := repo.Close(); err != nil {
		t.Fatalf("Close failed: %v", err)
	}

	var out bytes.Buffer
	var errOut bytes.Buffer
	code := newCLI(&out, &errOut).execute([]string{"run", scn.ID, "--db", dbPath, "--timeout", "2s"})
	if code != exitSuccess {
		t.Fatalf("expected exit 0, got %d stderr=%s stdout=%s", code, errOut.String(), out.String())
	}
	if !strings.Contains(out.String(), "completed "+scn.ID) {
		t.Fatalf("expected completed output, got %q", out.String())
	}
}

func TestExecuteRunTimeoutIncludesInitialRegister(t *testing.T) {
	registrar, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer registrar.Close()
	dbPath := filepath.Join(t.TempDir(), "scenarios.db")
	repo, err := scenariosqlite.NewRepository(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	flow := fmt.Sprintf(`{"nodes":[{"id":"phone","type":"sipInstance","data":{"dn":"100","register":true,"pbxHost":"127.0.0.1","pbxPort":"%d"}}],"edges":[]}`, registrar.LocalAddr().(*net.UDPAddr).Port)
	scenario, err := repo.CreateScenarioWithFlowData(t.Context(), "default", "Waiting for registrar", flow)
	if closeErr := repo.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		t.Fatal(err)
	}

	stopRegistrar := make(chan struct{})
	received := make(chan error, 1)
	go func() {
		var packet [4096]byte
		n, source, err := registrar.ReadFromUDP(packet[:])
		if err != nil {
			received <- err
			return
		}
		msg, err := sip.NewParser().ParseSIP(packet[:n])
		req, ok := msg.(*sip.Request)
		if err != nil || !ok || req.Method != sip.REGISTER {
			received <- fmt.Errorf("expected initial REGISTER, got %v", err)
			return
		}
		received <- nil
		select {
		case <-time.After(500 * time.Millisecond):
			res := sip.NewResponseFromRequest(req, sip.StatusServiceUnavailable, "Service Unavailable", nil)
			_, _ = registrar.WriteToUDP([]byte(res.String()), source)
		case <-stopRegistrar:
		}
	}()
	defer close(stopRegistrar)

	reportPath := filepath.Join(t.TempDir(), "report.json")
	var stdout, stderr bytes.Buffer
	code := newCLI(&stdout, &stderr).execute([]string{"run", scenario.ID, "--db", dbPath, "--no-log-db", "--timeout", "150ms", "--report-json", reportPath})
	if code != 124 {
		t.Fatalf("exit %d while initial REGISTER had no response before its deadline; want 124: %s", code, stderr.String())
	}
	select {
	case err := <-received:
		if err != nil {
			t.Fatal(err)
		}
	default:
		t.Fatal("deadline test did not reach the registrar")
	}
	raw, err := os.ReadFile(reportPath)
	if err != nil {
		t.Fatal(err)
	}
	var result runReport
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.Execution != "timed_out" || result.Result != "FAIL" {
		t.Fatalf("expected timed-out report, got %+v", result)
	}
}

func TestRunWaitsForTerminalCompletedEvent(t *testing.T) {
	runner := &fakeRunner{
		start: func(r *fakeRunner, scenarioID string) error {
			go func() {
				r.emit(appexecution.EventStarted, map[string]interface{}{"scenarioId": scenarioID})
				r.emit(appexecution.EventActionLog, map[string]interface{}{"level": "info", "message": "running"})
				r.emit(appexecution.EventCompleted, map[string]interface{}{"scenarioId": scenarioID})
			}()
			return nil
		},
	}

	var out bytes.Buffer
	code := runScenarioWithRunner(runner, runOptions{
		scenarioID: "scenario-1",
		out:        &out,
		errOut:     &bytes.Buffer{},
	})
	if code != exitSuccess {
		t.Fatalf("expected exit 0, got %d", code)
	}
	if !strings.Contains(out.String(), "completed scenario-1") {
		t.Fatalf("expected completed output, got %q", out.String())
	}
}

func TestRunFailedEventMapsToExitFailure(t *testing.T) {
	runner := &fakeRunner{
		start: func(r *fakeRunner, scenarioID string) error {
			go r.emit(appexecution.EventFailed, map[string]interface{}{"error": "boom"})
			return nil
		},
	}

	var out bytes.Buffer
	code := runScenarioWithRunner(runner, runOptions{
		scenarioID: "scenario-1",
		out:        &out,
		errOut:     &bytes.Buffer{},
	})
	if code != exitFailure {
		t.Fatalf("expected exit 1, got %d", code)
	}
	if !strings.Contains(out.String(), "failed: boom") {
		t.Fatalf("expected failed output, got %q", out.String())
	}
}

func TestRunTimeoutMapsToExit124AndStops(t *testing.T) {
	runner := &fakeRunner{
		start: func(r *fakeRunner, scenarioID string) error {
			return nil
		},
	}

	code := runScenarioWithRunner(runner, runOptions{
		scenarioID: "scenario-1",
		timeout:    10 * time.Millisecond,
		timeoutSet: true,
		out:        &bytes.Buffer{},
		errOut:     &bytes.Buffer{},
		jsonOutput: true,
	})
	if code != exitTimeout {
		t.Fatalf("expected exit 124, got %d", code)
	}
	if runner.stopCount() != 1 {
		t.Fatalf("expected StopScenario once, got %d", runner.stopCount())
	}
}

func TestRunTimeoutIsSharedByStartupAndExecution(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		started := time.Now()
		runner := &fakeRunner{start: func(r *fakeRunner, id string) error {
			time.Sleep(80 * time.Millisecond)
			go func() {
				select {
				case <-time.After(50 * time.Millisecond):
					r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
				case <-r.ctx.Done():
				}
			}()
			return nil
		}}
		code := runScenarioWithRunner(runner, runOptions{
			scenarioID: "scenario-1", timeout: 100 * time.Millisecond, timeoutSet: true,
			out: &bytes.Buffer{}, errOut: &bytes.Buffer{},
		})
		if elapsed := time.Since(started); code != 124 || elapsed != 100*time.Millisecond {
			t.Fatalf("run returned %d after %s; want 124 at the original 100ms deadline", code, elapsed)
		}
	})
}

func TestRunInterruptDuringStartupMapsToExit130(t *testing.T) {
	ctx, interrupt := context.WithCancel(t.Context())
	defer interrupt()
	runner := &fakeRunner{start: func(r *fakeRunner, _ string) error {
		interrupt()
		if r.ctx == nil {
			return errors.New("runner received no cancellation context")
		}
		<-r.ctx.Done()
		return r.ctx.Err()
	}}
	var stderr bytes.Buffer
	code := runScenarioWithRunner(runner, runOptions{
		scenarioID: "scenario-1", parent: ctx, out: &bytes.Buffer{}, errOut: &stderr,
	})
	if code != 130 {
		t.Fatalf("interrupted startup returned %d, want 130: %s", code, stderr.String())
	}
}

type fakeRunner struct {
	mu      sync.Mutex
	emitter appexecution.EventEmitter
	stops   int
	ctx     context.Context
	start   func(*fakeRunner, string) error
}

func (r *fakeRunner) SetContext(ctx context.Context) {
	r.ctx = ctx
}

func (r *fakeRunner) SetEventEmitter(emitter appexecution.EventEmitter) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.emitter = emitter
}

func (r *fakeRunner) StartScenario(scenarioID string, _ *executionports.RegisterApproval) error {
	if r.start != nil {
		return r.start(r, scenarioID)
	}
	return nil
}

func (r *fakeRunner) StopScenario() error {
	r.mu.Lock()
	r.stops++
	r.mu.Unlock()
	r.emit(appexecution.EventStopped, map[string]interface{}{})
	return nil
}

func (r *fakeRunner) emit(eventName string, data map[string]interface{}) {
	r.mu.Lock()
	emitter := r.emitter
	r.mu.Unlock()
	if emitter != nil {
		emitter.Emit(eventName, data)
	}
}

func (r *fakeRunner) stopCount() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.stops
}

func TestRegisterOverlayRegistrationEventsStayOutOfCLIOutput(t *testing.T) {
	for _, jsonOutput := range []bool{true, false} {
		run := func(registration bool) string {
			runner := &fakeRunner{start: func(r *fakeRunner, id string) error {
				if registration {
					r.emit(executionports.EventRegistration, map[string]any{
						"scenarioId": id, "instanceId": "phone", "total": 1, "registered": 1, "failed": 0, "done": true,
						"items": []map[string]any{{"dn": "0200", "status": "registered", "code": 200, "reason": "", "authUser": "alice", "registrar": "pbx.internal:5060", "expires": 120}},
					})
				}
				r.emit(appexecution.EventStarted, map[string]any{"scenarioId": id})
				r.emit(appexecution.EventActionLog, map[string]any{"level": "info", "message": "Registered DN"})
				r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
				return nil
			}}
			var out bytes.Buffer
			if code := runScenarioWithRunner(runner, runOptions{scenarioID: "scenario-1", out: &out, errOut: &bytes.Buffer{}, jsonOutput: jsonOutput}); code != exitSuccess {
				t.Fatalf("run exited %d: %s", code, out.String())
			}
			return out.String()
		}
		if baseline, got := run(false), run(true); got != baseline || strings.Contains(got, "pbx.internal") || strings.Contains(got, "alice") {
			t.Fatalf("registration events changed CLI output (json=%v):\n%s\nwant:\n%s", jsonOutput, got, baseline)
		}
	}
}
