package main

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"strings"
	"testing"

	"teleflow/internal/app/execution/sipcheck"
)

func TestProtocolReportsIncludeExamplesAndOmittedKinds(t *testing.T) {
	problem := sipcheck.ProtocolProblem{Direction: "received", Message: "200 (INVITE)", Problem: "SDP: unsupported media", Count: 2, CallID: "dialog", Instance: "caller", Example: "m=audio <invalid>", Raw: "private-wire-secret"}
	r := runReport{ScenarioID: "lab", Result: "FAIL", Execution: "completed", Metrics: sipcheck.Metrics{SIPMessages: 5, SIPProblems: 7, ProtocolKindsDropped: 3}, ProtocolChecks: exportedProtocolChecks([]sipcheck.ProtocolProblem{problem})}
	for _, format := range []string{"text", "json", "html", "events"} {
		t.Run(format, func(t *testing.T) {
			var out bytes.Buffer
			var err error
			switch format {
			case "text":
				err = r.writeOutput(&out, false)
			case "json":
				err = r.writeJSON(&out)
			case "html":
				err = r.writeHTML(&out, nil)
			case "events":
				err = r.writeOutput(&out, true)
			}
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(out.String(), "private-wire-secret") || strings.Contains(out.String(), `"raw"`) {
				t.Fatal("raw SIP data leaked into report")
			}
			if format == "json" || format == "events" {
				var data map[string]any
				if err := json.Unmarshal(out.Bytes(), &data); err != nil {
					t.Fatal(err)
				}
				if format == "events" {
					data = data["data"].(map[string]any)
				}
				if data["metrics"].(map[string]any)["protocolKindsDropped"] != float64(3) || data["protocolChecks"].([]any)[0].(map[string]any)["example"] != problem.Example {
					t.Fatalf("missing structured protocol evidence: %s", &out)
				}
				return
			}
			wantExample := problem.Example
			if format == "html" {
				wantExample = "m=audio &lt;invalid&gt;"
			}
			if !strings.Contains(out.String(), wantExample) || !strings.Contains(out.String(), "3 more kinds not listed") {
				t.Fatalf("missing example or omitted-kind warning: %s", &out)
			}
		})
	}
	if problem.Raw != "private-wire-secret" {
		t.Fatal("export mutated the original protocol evidence")
	}
}

func TestJUnitProblemGateIncludesProtocolEvidence(t *testing.T) {
	r := runReport{ScenarioID: "lab", Metrics: sipcheck.Metrics{SIPMessages: 1, SIPProblems: 1, ProtocolKindsDropped: 2}, Gates: []sipcheck.GateCheck{{Metric: "problems", Operator: "<=", Limit: 0, Passed: false, Reason: "problems 1 exceeds 0"}}, ProtocolChecks: []sipcheck.ProtocolProblem{{Direction: "received", Message: "200 (INVITE)", Problem: "SDP: invalid direction", Count: 1, CallID: "dialog", Example: "a=invalid"}}}
	var out bytes.Buffer
	if err := r.writeJUnit(&out); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Cases []junitCase `xml:"testcase"`
	}
	if err := xml.Unmarshal(out.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	var failure *junitFailure
	var informational string
	for _, c := range suite.Cases {
		if c.Name == "Gate problems<=0" {
			failure = c.Failure
		}
		if c.Name == "SIP/SDP checks" {
			informational = c.SystemOut
			if c.Failure != nil {
				t.Fatal("protocol informational case became a failure")
			}
		}
	}
	if failure == nil || !strings.Contains(failure.Details, "SDP: invalid direction") || !strings.Contains(failure.Details, "Call-ID dialog") || !strings.Contains(failure.Details, "a=invalid") || !strings.Contains(failure.Details, "2 more kinds not listed") || failure.Details != informational {
		t.Fatalf("gate failure lacks informational protocol evidence: failure=%+v informational=%q", failure, informational)
	}
}
