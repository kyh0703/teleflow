package report

import (
	"strings"
	"testing"

	"teleflow/internal/app/execution/sipcheck"
)

func renderReport(t *testing.T, report HTML) string {
	t.Helper()
	var page strings.Builder
	if err := report.Write(&page); err != nil {
		t.Fatal(err)
	}
	return page.String()
}

func TestReportHighlightsFailedRulesBeforeDiagnostics(t *testing.T) {
	latency := 195.0
	page := renderReport(t, HTML{
		Scenario: "Branch <A>", Result: "FAIL", Execution: "completed",
		Checks: []sipcheck.Check{
			{Method: "OPTIONS", Code: 202, Passed: true},
			{Method: "INVITE", Code: 200, ObservedCodes: []int{180, 486}},
		},
		Gates: []sipcheck.GateCheck{{Metric: "p95", Operator: "<=", Limit: 150, Actual: &latency}},
		CallChecks: []sipcheck.CallCheck{{Rule: "CALL TX INVITE -> RX INVITE=200", Calls: 3, PassedCalls: 2,
			Failures: []sipcheck.CallFailure{{Step: "RX INVITE=200", Reason: "unexpected final response", CallID: "desk-<42>"}},
		}},
		Metrics: sipcheck.Metrics{ResponseSamples: 3, P95: &latency},
	})
	summary, _, _ := strings.Cut(page, `id="metrics"`)
	for _, want := range []string{"1 of 4 checks passed", "INVITE 200", "180", "486", "desk-&lt;42&gt;", "unexpected final response", "195.00 ms", "150 ms"} {
		if !strings.Contains(summary, want) {
			t.Errorf("missing %q from the run summary", want)
		}
	}
	if strings.Contains(page, `href="#sip-INVITE"`) || strings.Contains(page, "desk-<42>") || strings.Contains(page, "Received <code>200</code>") {
		t.Error("failed response without captured messages should not claim success, link to missing evidence or expose markup")
	}
}

func TestReportDistinguishesStoppedRunFromMissingOrZeroSamples(t *testing.T) {
	zero := 0.0
	data := HTML{Scenario: "Lab", Result: "STOPPED", Execution: "stopped", Metrics: sipcheck.Metrics{Attempted: 1, ASR: &zero}}
	data.Metrics.RTP.Windows = 1
	page := renderReport(t, data)
	for _, want := range []string{"STOPPED", "Partial run", "0.00%", "No samples", "No inbound G.711 packets"} {
		if !strings.Contains(page, want) {
			t.Errorf("stopped run missing %q", want)
		}
	}
	if strings.Contains(page, "0 ms") || strings.Contains(page, ">FAIL<") || strings.Contains(page, "0 of 0 checks passed") {
		t.Error("a stopped run without timing samples must not invent measurements or a check verdict")
	}
}

func TestReportExplainsCoverageFailureWithZeroPacketLoss(t *testing.T) {
	zero := 0.0
	data := HTML{Scenario: "Media", Result: "FAIL", Execution: "completed"}
	data.Metrics.RTP.Windows = 2
	data.Metrics.RTP.LossWindows = 1
	data.Metrics.RTP.Received = 15
	data.Metrics.RTP.LossPercent = &zero
	data.Gates = []sipcheck.GateCheck{{
		Metric: "loss", Operator: "<=", Limit: 1, Actual: &zero,
		Reason: "incomplete RTP coverage: 1/2 eligible windows",
	}}
	page := renderReport(t, data)
	summary, _, _ := strings.Cut(page, `id="metrics"`)
	for _, want := range []string{"0.00%", "1/2 eligible windows", `href="#rtp-metrics"`} {
		if !strings.Contains(summary, want) {
			t.Errorf("coverage failure is missing %q from the run summary", want)
		}
	}
	if strings.Contains(page, "0.00 ms") {
		t.Error("unmeasured jitter was reported as zero")
	}
}

func TestReportSeparatesProtocolWarningsFromRunVerdict(t *testing.T) {
	page := renderReport(t, HTML{
		Scenario: "Expected rejection", Result: "PASS", Execution: "completed",
		Metrics: sipcheck.Metrics{SIPMessages: 1, SIPProblems: 1},
		ProtocolChecks: []sipcheck.ProtocolProblem{{Message: "486 (INVITE)", Problem: "To: no tag", Raw: "secret"}},
	})
	for _, want := range []string{"PASS", "Execution only", `href="#protocol-checks"`, "To: no tag"} {
		if !strings.Contains(page, want) {
			t.Errorf("execution-only report missing %q", want)
		}
	}
	if strings.Contains(page, ">FAIL<") || strings.Contains(page, "secret") {
		t.Error("non-gating protocol evidence changed the verdict or leaked raw SIP")
	}
}
