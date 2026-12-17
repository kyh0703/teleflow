package compiler

import (
	"strings"
	"testing"
)

func TestLoadPlanRejectsReachableCycle(t *testing.T) {
	flow := `{"nodes":[{"id":"p","type":"trunkPool","data":{"pbxHost":"127.0.0.1","cps":1,"maxCall":10,"concurrencyCall":1}},{"id":"a","type":"event","data":{"event":"Timeout","timeout":10}},{"id":"b","type":"event","data":{"event":"Timeout","timeout":20}}],"edges":[{"source":"p","target":"a"},{"source":"a","target":"b"},{"source":"b","target":"a","sourceHandle":"failure"}]}`
	if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("load scenario cycle was not rejected: %v", err)
	}
}

func TestLoadPlanCompilesInitialStageAndRespectsRowLimit(t *testing.T) {
	flow := valuesFlow(t, map[string]any{
		"maxCall": 2, "valuesCsv": "number\n600\n601\n602\n", "valuesEachRowOnce": true,
		"loadPlan": map[string]any{
			"stages": []any{map[string]any{"seconds": 10, "cps": 5, "concurrent": 2}, map[string]any{"seconds": 5, "cps": 12, "concurrent": 3}},
			"repeat": true, "durationSeconds": 45, "minAsr": 97.5, "maxPddMs": 400, "maxLossPercent": 0, "minSamples": 2, "maxFailures": 3,
		},
	}, "{{number}}")
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	pool := graph.Instances["pool"].Pool
	if pool.CPS != 5 || pool.ConcurrencyCalls != 2 || pool.MaxCalls != 2 || pool.MaxConcurrency != 3 || pool.TotalLimit() != 3 {
		t.Fatalf("unexpected initial load or capacity: %+v", pool)
	}
	plan := pool.LoadPlan
	if plan == nil || len(plan.Stages) != 2 || plan.Stages[1].CPS != 12 || !plan.Repeat || plan.DurationSeconds != 45 || plan.MinASR != 97.5 || plan.MaxPDDMS != 400 || plan.MaxLossPercent == nil || *plan.MaxLossPercent != 0 || plan.MinSamples != 2 || plan.MaxFailures != 3 {
		t.Fatalf("unexpected plan: %+v", plan)
	}
}

func TestLoadPlanRejectsInvalidInputs(t *testing.T) {
	for _, input := range []string{
		`null`, `[]`, `{"repeat":true}`, `{"stages":[],"repeat":true}`, `{"repeat":1}`, `{"unknown":false}`,
		`{"durationSeconds":0}`, `{"durationSeconds":86401}`, `{"minAsr":101}`, `{"minAsr":0}`, `{"maxLossPercent":-1}`,
		`{"maxLossPercent":null}`, `{"maxPddMs":60001}`, `{"minSamples":1.5}`, `{"maxFailures":100001}`,
		`{"stages":null}`, `{"stages":[{}]}`, `{"stages":[{"cps":1,"concurrent":1,"seconds":0}]}`,
		`{"stages":[{"cps":1001,"concurrent":1,"seconds":1}]}`, `{"stages":[{"cps":1,"concurrent":1001,"seconds":1}]}`,
		`{"stages":[{"cps":"10","concurrent":1,"seconds":1}]}`, `{"stages":[{"cps":2,"concurrent":2,"seconds":1,"x":0}]}`,
		`{"stages":[` + strings.Repeat(`{"cps":1,"concurrent":1,"seconds":1},`, 64) + `{"cps":1,"concurrent":1,"seconds":1}]}`,
	} {
		flow := `{"nodes":[{"id":"pool","type":"trunkPool","data":{"maxCall":10,"cps":1,"concurrencyCall":1,"loadPlan":` + input + `}}]}`
		if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), "loadPlan") {
			t.Errorf("plan %s: expected loadPlan error, got %v", input, err)
		}
	}
	if _, err := ParseScenario(`{"nodes":[{"id":"p","type":"phone","data":{"dn":"100","loadPlan":{}}}]}`); err == nil || !strings.Contains(err.Error(), "loadPlan") {
		t.Fatalf("non-pool node accepted loadPlan: %v", err)
	}
}

func TestLoadPlanLaterStageCannotBypassIncomingRowMatching(t *testing.T) {
	flow := `{"nodes":[{"id":"pool","type":"phonePool","data":{"startDn":"100","endDn":"101","maxCall":2,"cps":1,"concurrencyCall":1,"valuesCsv":"number\n600\n601\n","loadPlan":{"stages":[{"seconds":2,"cps":1,"concurrent":1},{"seconds":2,"cps":2,"concurrent":2}]}}},
		{"id":"incoming","type":"event","data":{"event":"Incoming","number":"{{number}}"}}],"edges":[{"source":"pool","target":"incoming"}]}`
	if _, err := ParseScenario(flow); err == nil || !strings.Contains(err.Error(), "incomingNumber") {
		t.Fatalf("expected per-row matching error for second stage, got %v", err)
	}
}

func TestLiveTotalRechecksCountedHeaders(t *testing.T) {
	flow := headerFlow(t, "MakeCall", []any{map[string]any{"name": "X-Case", "value": strings.Repeat("a", 1019) + "{{x}}"}}, "x\n99996+1\n")
	graph, err := ParseScenario(flow)
	if err != nil {
		t.Fatal(err)
	}
	chain := graph.Instances["pool"]
	if err := chain.ValidateTotal(5); err == nil || !strings.Contains(err.Error(), "SIP header") {
		t.Fatalf("unsafe fifth header accepted: %v", err)
	}
	if chain.Pool.MaxCalls != 4 {
		t.Fatal("rejected total modified the saved pool")
	}
}
