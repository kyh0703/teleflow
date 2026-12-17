package binding

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"teleflow/internal/app/execution/sipcheck"
)

func TestScenarioReportPreservesStoppedVerdictAndSIPDiagnostics(t *testing.T) {
	path := filepath.Join(t.TempDir(), "report.html")
	p95 := 195.0
	result := sipcheck.Result{
		Execution: "stopped",
		Metrics:   sipcheck.Metrics{P95: &p95},
		Gates:     []sipcheck.GateCheck{{Metric: "p95", Operator: "<=", Limit: 150, Actual: &p95}},
		Checks:    []sipcheck.Check{{Method: "INVITE", Code: 200, ObservedCodes: []int{486}}},
		Evidence: map[string][]sipcheck.Message{"INVITE": {
			{Direction: "received", Code: 486, Reason: "Busy <desk>", CallID: "pbx-call-1"},
		}},
	}
	if err := writeScenarioTestReport(path, "<PBX regression>", "log-run-7", result); err != nil {
		t.Fatal(err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	html := string(contents)
	for _, want := range []string{">STOPPED</span>", "&lt;PBX regression&gt;", "p95&lt;=150", "195.00", `href="#sip-INVITE"`, "486 Busy &lt;desk&gt;", "pbx-call-1", "<code>log-run-7</code>"} {
		if !strings.Contains(html, want) {
			t.Errorf("saved report missing %q", want)
		}
	}
	if strings.Contains(html, "<PBX regression>") || strings.Contains(html, "Busy <desk>") {
		t.Fatal("saved report contained unescaped text from the scenario or peer")
	}
}
