package main

import (
	"bytes"
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	scenariosqlite "teleflow/internal/adapters/sqlite/scenario"
	appexecution "teleflow/internal/app/execution"
	executionports "teleflow/internal/core/execution/ports"
	scenariodomain "teleflow/internal/core/scenario/domain"
)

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

type fakeRunner struct {
	mu      sync.Mutex
	emitter executionports.EventEmitter
	stops   int
	start   func(*fakeRunner, string) error
}

func (r *fakeRunner) SetEventEmitter(emitter executionports.EventEmitter) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.emitter = emitter
}

func (r *fakeRunner) StartScenario(scenarioID string) error {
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
		emitter.Emit(fakeEvent(eventName, data))
	}
}

func fakeEvent(eventName string, data map[string]interface{}) executionports.Event {
	switch eventName {
	case appexecution.EventStarted:
		scenarioID, _ := data["scenarioId"].(string)
		return executionports.ScenarioLifecycleEvent{Event: executionports.EventStarted, ScenarioID: scenarioID}
	case appexecution.EventCompleted:
		scenarioID, _ := data["scenarioId"].(string)
		return executionports.ScenarioLifecycleEvent{Event: executionports.EventCompleted, ScenarioID: scenarioID}
	case appexecution.EventFailed:
		errMsg, _ := data["error"].(string)
		return executionports.ScenarioLifecycleEvent{Event: executionports.EventFailed, Error: errMsg}
	case appexecution.EventStopped:
		return executionports.ScenarioLifecycleEvent{Event: executionports.EventStopped}
	case appexecution.EventActionLog:
		level, _ := data["level"].(string)
		message, _ := data["message"].(string)
		return executionports.ActionLogEvent{Level: level, Message: message}
	default:
		return executionports.ScenarioLifecycleEvent{Event: executionports.EventName(eventName)}
	}
}

func (r *fakeRunner) stopCount() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.stops
}
