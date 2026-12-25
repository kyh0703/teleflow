package execution

import (
	"context"
	"errors"
	"testing"

	"teleflow/internal/app/execution/testhistory"
)

type blockedHistory struct {
	entered chan struct{}
	release chan struct{}
}

func (r blockedHistory) SaveTestRun(ctx context.Context, _ testhistory.Run) error {
	close(r.entered)
	select {
	case <-r.release:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (r blockedHistory) ListTestRuns(context.Context, string, int64) (testhistory.Page, error) {
	return testhistory.Page{}, nil
}

func TestShutdownDrainsHistoryEvenWhenEngineIsIdle(t *testing.T) {
	repo := blockedHistory{entered: make(chan struct{}), release: make(chan struct{})}
	runner := &testRunner{}
	service := NewServiceWithHistory(runner, repo)
	runner.start = func(id string) error {
		go runner.emitter.Emit(EventCompleted, map[string]any{"scenarioId": id})
		return nil
	}
	runDone := make(chan error, 1)
	go func() {
		result, err := service.RunMonitoredTest("lab", nil, "p95<=100", "desktop", nil)
		if result.HistoryError != "" {
			err = errors.Join(err, errors.New(result.HistoryError))
		}
		runDone <- err
	}()
	select {
	case <-repo.entered:
	case <-t.Context().Done():
		t.Fatal("history write did not start")
	}
	if !service.WorkspaceBusy() {
		close(repo.release)
		t.Fatal("workspace switch allowed before history was persisted")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	err := service.Shutdown(ctx)
	if !errors.Is(err, context.Canceled) {
		close(repo.release)
		t.Fatalf("shutdown ignored pending history write while engine was idle: %v", err)
	}
	close(repo.release)
	if err := service.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := <-runDone; err != nil {
		t.Fatal(err)
	}
	if err := service.StartScenario("another", nil); err == nil {
		t.Fatal("shutdown allowed a new scenario")
	}
}
