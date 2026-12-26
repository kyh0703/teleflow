package execution

import (
	"errors"
	"testing"

	"teleflow/internal/core/execution/ports"
)

type loadRunner struct {
	testRunner
	set ports.PoolLoadSetter
}

func (r *loadRunner) PoolLoadSetter(poolID string) ports.PoolLoadSetter {
	if poolID != "pool" {
		return nil
	}
	return r.set
}

func (r *loadRunner) PoolController(poolID string) ports.PoolController {
	if poolID != "pool" {
		return nil
	}
	return func(action string, value int) error {
		if action != "total" {
			return errors.New("unexpected command")
		}
		return r.set(value, 0)
	}
}

func TestPoolControlScopedToActiveTest(t *testing.T) {
	var planned int
	runner := &loadRunner{set: func(value, _ int) error { planned = value; return nil }}
	service := NewService(runner)
	runner.start = func(string) error {
		for _, key := range [][2]string{{"other", "pool"}, {"active", "other"}} {
			if err := service.ControlPool(key[0], key[1], "total", 10); err == nil || planned != 0 {
				t.Fatal("changed an unrelated run")
			}
		}
		if err := service.ControlPool("active", "pool", "total", 30); err != nil || planned != 30 {
			t.Fatalf("change total: %d, %v", planned, err)
		}
		runner.emitter.Emit(EventStopped, nil)
		return nil
	}
	if _, err := service.RunMonitoredTest("lab", nil, "p95<=100", "active", nil); err != nil {
		t.Fatal(err)
	}
	if err := service.ControlPool("active", "pool", "total", 60); err == nil || planned != 30 {
		t.Fatal("updated a finished test")
	}
}

func TestSetPoolLoadCannotRetargetAnotherRun(t *testing.T) {
	runner := &loadRunner{}
	service := NewService(runner)
	entered := make(chan struct{})
	release := make(chan struct{})
	ended := errors.New("old pool ended")
	pending := make(chan error, 1)
	runner.set = func(cps, concurrency int) error {
		close(entered)
		<-release
		return ended
	}
	runner.start = func(string) error {
		go func() { pending <- service.SetPoolLoad("old", "pool", 8, 2) }()
		select {
		case <-entered:
		case err := <-pending:
			t.Fatalf("active pool update failed: %v", err)
		}
		runner.emitter.Emit(EventCompleted, nil)
		return nil
	}
	if _, err := service.RunMonitoredTest("lab", nil, "p95<=100", "old", nil); err != nil {
		t.Fatal(err)
	}
	var applied [][2]int
	runner.set = func(cps, concurrency int) error {
		applied = append(applied, [2]int{cps, concurrency})
		return nil
	}
	runner.start = func(string) error {
		close(release)
		if err := <-pending; !errors.Is(err, ended) {
			t.Fatalf("in-flight update returned %v", err)
		}
		for _, key := range [][2]string{{"old", "pool"}, {"", "pool"}, {"new", "missing"}} {
			if err := service.SetPoolLoad(key[0], key[1], 5, 3); err == nil {
				t.Fatalf("accepted invalid run or pool: %v", key)
			}
		}
		if err := service.SetPoolLoad("new", "pool", 3, 2); err != nil {
			t.Fatal(err)
		}
		runner.emitter.Emit(EventStopped, nil)
		return nil
	}
	if _, err := service.RunMonitoredTest("lab", nil, "p95<=100", "new", nil); err != nil {
		t.Fatal(err)
	}
	if err := service.SetPoolLoad("new", "pool", 8, 2); err == nil {
		t.Fatal("stopped run accepted an update")
	}
	if len(applied) != 1 || applied[0] != [2]int{3, 2} {
		t.Fatalf("new run applied %v", applied)
	}
}

func TestPoolProgressIsTaggedAndOnlySentToMonitoredRuns(t *testing.T) {
	runner := &testRunner{}
	service := NewService(runner)
	var received []map[string]any
	service.SetEventEmitter(emitFunc(func(name string, data map[string]any) {
		if name == ports.EventPoolLoad {
			received = append(received, data)
		}
	}))
	runner.start = func(id string) error {
		runner.emitter.Emit(ports.EventPoolLoad, map[string]any{"sample": ports.PoolLoadSample{PoolID: "pool", Started: 1, Active: 1}})
		runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	if _, err := service.RunMonitoredTest("lab", nil, "p95<=100", "desktop-123", nil); err != nil {
		t.Fatal(err)
	}
	if err := service.StartScenario("lab", nil); err != nil {
		t.Fatal(err)
	}
	if len(received) != 1 || received[0]["runId"] != "desktop-123" {
		t.Fatalf("unexpected progress routing: %+v", received)
	}
	if point, ok := received[0]["sample"].(ports.PoolLoadSample); !ok || point.PoolID != "pool" || point.Active != 1 {
		t.Fatalf("missing active sample: %+v", received[0])
	}
}
