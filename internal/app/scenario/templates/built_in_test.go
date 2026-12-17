package templates_test

import (
	"path/filepath"
	"testing"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/scenario/templates"
	"teleflow/internal/core/execution/compiler"
)

func TestBuiltInSIPChecksHaveSavedLocalScenariosAndUsableRules(t *testing.T) {
	wav := filepath.Join(t.TempDir(), "tone.wav")
	scenarios, err := templates.BuildBuiltInScenarios(wav)
	if err != nil {
		t.Fatal(err)
	}
	wantIDs := []string{
		"builtin-check-call-audio", "builtin-check-dtmf-rtp", "builtin-check-dtmf-inband", "builtin-check-dtmf-info",
		"builtin-check-prack", "builtin-check-hold-resume", "builtin-check-transfer",
		"builtin-check-direct-call", "builtin-check-ringing",
	}
	checks := templates.BuiltInChecks()
	if len(checks) != len(wantIDs) || len(scenarios) != len(wantIDs) {
		t.Fatalf("expected %d installed scenarios and check rows, got %d and %d", len(wantIDs), len(scenarios), len(checks))
	}
	for i, id := range wantIDs {
		if scenarios[i].ID != id || checks[i].ScenarioID != id || len(checks[i].Expectations) == 0 {
			t.Fatalf("scenario %q has no matching prefilled test: %+v", scenarios[i].ID, checks[i])
		}
		for _, want := range checks[i].Expectations {
			if _, err := sipcheck.Parse(want); err != nil {
				t.Fatalf("%s has an unusable SIP assertion %q: %v", id, want, err)
			}
		}
		graph, err := compiler.ParseScenario(scenarios[i].FlowData)
		if err != nil {
			t.Fatal(err)
		}
		if err := graph.ValidateLocalOnly(); err != nil {
			t.Fatalf("%s cannot run in the guarded starter suite: %v", id, err)
		}
		for _, start := range graph.Instances {
			cfg := start.Config
			if cfg.PBXHost != "127.0.0.1" || cfg.PBXTransport != "UDP" || cfg.Register || cfg.UseCustomLocalEndpoint || cfg.PBXPort != "" {
				t.Fatalf("%s uses an external address, registration, or a fixed port: %+v", id, cfg)
			}
		}
		for _, node := range graph.Nodes {
			if (id == "builtin-check-direct-call" || id == "builtin-check-ringing") && node.FilePath != "" {
				t.Fatalf("%s should not require a local file: %+v", id, node)
			}
			if node.Command == "PlayAudio" && node.FilePath != wav {
				t.Fatalf("%s depends on a different user-provided audio file: %+v", id, node)
			}
		}
	}
}
