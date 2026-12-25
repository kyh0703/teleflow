package diago

import (
	"context"
	"teleflow/internal/adapters/wails/logbridge"
	"teleflow/internal/app/execution"
	"testing"
)

type sequencedRunner struct {
	*Engine
	ctx context.Context
}

func (r *sequencedRunner) SetContext(ctx context.Context) { r.ctx = ctx; r.Engine.SetContext(ctx) }
func (r *sequencedRunner) StartScenario(id string) error {
	r.emitActionLog("node", "instance", "engine before", "info")
	logbridge.NewSlogLogger(r.ctx, "instance").Debug("library between")
	r.emitActionLog("node", "instance", "engine after", "info")
	r.emitScenarioCompleted(id)
	return nil
}

type sequenceCapture struct {
	sequences []int64
	levels    []string
}

func (c *sequenceCapture) Emit(name string, data map[string]any) {
	if name == execution.EventActionLog {
		c.sequences = append(c.sequences, data["sequence"].(int64))
		c.levels = append(c.levels, data["level"].(string))
	}
}
func TestEngineAndLogbridgeShareMonotonicSequence(t *testing.T) {
	runner := &sequencedRunner{Engine: NewEngine(nil)}
	service := execution.NewService(runner)
	capture := &sequenceCapture{}
	service.SetEventEmitter(capture)
	for range 2 {
		if err := service.StartScenario("s", nil); err != nil {
			t.Fatal(err)
		}
	}
	if len(capture.sequences) != 6 {
		t.Fatalf("missing interleaved logs: %+v", capture)
	}
	for i, sequence := range capture.sequences {
		if i > 0 && sequence <= capture.sequences[i-1] {
			t.Fatalf("nonmonotonic sequence: %v", capture.sequences)
		}
	}
	if capture.levels[1] != "debug" || capture.levels[4] != "debug" {
		t.Fatalf("debug collapsed into info: %v", capture.levels)
	}
}
