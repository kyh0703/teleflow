package main

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"html"
	"strings"
	"testing"

	"teleflow/internal/app/execution/sipcheck"
)

func TestCallSequenceFailureIsDiagnosableInReports(t *testing.T) {
	const passedRule = "CALL TX INVITE -> RX INVITE=180"
	const failedRule = "CALL TX INVITE -> RX INVITE=200 <= 1500ms"
	const reason = "response exceeded the time limit"
	var elapsed, limit int64 = 1510, 1500
	r := runReport{
		ScenarioID: "lab", Result: "FAIL", Execution: "completed",
		CallChecks: []sipcheck.CallCheck{
			{Rule: passedRule, Passed: true, Calls: 2, PassedCalls: 2},
			{Rule: failedRule, Calls: 2, PassedCalls: 1, Failures: []sipcheck.CallFailure{{
				CallID: "late-call", Instance: "lab <trunk>", Step: "RX INVITE=200",
				Observed: "RX INVITE=200", ElapsedMS: &elapsed, LimitMS: &limit, Reason: reason,
			}}},
		},
	}

	var junit bytes.Buffer
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Tests    int `xml:"tests,attr"`
		Failures int `xml:"failures,attr"`
		Cases    []struct {
			Name    string `xml:"name,attr"`
			Failure *struct {
				Details string `xml:",chardata"`
			} `xml:"failure"`
		} `xml:"testcase"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if suite.Tests != 3 || suite.Failures != 1 || len(suite.Cases) != 3 {
		t.Fatalf("JUnit did not count both rules and the scenario: %s", &junit)
	}
	if suite.Cases[1].Name != passedRule || suite.Cases[1].Failure != nil || suite.Cases[2].Name != failedRule || suite.Cases[2].Failure == nil {
		t.Fatalf("incorrect pass/fail verdict for call rules: %s", &junit)
	}

	var text, html bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&html, nil); err != nil {
		t.Fatal(err)
	}
	for _, diagnostic := range []string{"late-call", "RX INVITE=200", "1510 ms", "1500 ms", reason} {
		if !strings.Contains(suite.Cases[2].Failure.Details, diagnostic) || !strings.Contains(text.String(), diagnostic) || !strings.Contains(html.String(), diagnostic) {
			t.Errorf("missing diagnostic %q in JUnit failure, text or HTML", diagnostic)
		}
	}
	if !strings.Contains(html.String(), "lab &lt;trunk&gt;") || strings.Contains(html.String(), "lab <trunk>") {
		t.Error("HTML did not escape the SIP instance label")
	}
}

func TestExpectTransferUsesTheSharedRule(t *testing.T) {
	const arguments = `"Transferor" VIA "Peer" TO "Target" NUMBER 300`
	var options testOptions
	if err := options.setFlag("--expect-transfer", arguments); err != nil {
		t.Fatal(err)
	}
	result := sipcheck.NewTracker(options.expectations, false).Finish("completed", "", nil)
	if result.Passed || len(result.CallChecks) != 1 || result.CallChecks[0].Rule != "TRANSFER "+arguments {
		t.Fatalf("a run without transfer evidence should fail the transfer rule: %+v", result)
	}
}

func TestExpectTransferRequiresNumber(t *testing.T) {
	var options testOptions
	err := options.setFlag("--expect-transfer", `"Transferor" VIA "Peer" TO "Target"`)
	if err == nil || !strings.HasPrefix(err.Error(), "--expect-transfer:") {
		t.Fatalf("expected a transfer flag error for a missing number, got %v", err)
	}
}

func TestTransferFailureDetailsAreDistinctInReports(t *testing.T) {
	var r runReport
	err := json.Unmarshal([]byte(`{
		"scenarioId": "lab",
		"result": "FAIL",
		"execution": "completed",
		"callChecks": [{
			"rule": "TRANSFER \"Transferor\" VIA \"Peer\" TO \"Target\" NUMBER 300",
			"passed": false,
			"calls": 1,
			"passedCalls": 0,
			"failures": [{
				"callId": "target-dialog", "instance": "Target", "step": "Transferred audio",
				"reason": "Target received only silent RTP"
			}],
			"transfers": [{
				"transferor": "Transferor", "peer": "Peer", "target": "Target", "number": "300",
				"originalCallId": "original-dialog", "consultCallId": "consult-dialog",
				"referCode": 202, "notifyCode": 200, "peerCallId": "peer-dialog", "targetCallId": "target-dialog",
				"connected": true, "originalClosed": true, "consultClosed": false, "passed": false,
				"peerAudio": {"status": "audible", "windows": 2, "audioPackets": 11, "nonSilentPackets": 8},
				"targetAudio": {"status": "silent", "windows": 1, "audioPackets": 9, "nonSilentPackets": 0}
			}]
		}]
	}`), &r)
	if err != nil {
		t.Fatal(err)
	}
	var text, html, junit bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&html, nil); err != nil {
		t.Fatal(err)
	}
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Cases []junitCase `xml:"testcase"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Cases) != 2 || suite.Cases[1].Failure == nil {
		t.Fatalf("JUnit omitted the failed transfer rule: %s", &junit)
	}

	for label, output := range map[string]string{
		"text": text.String(), "HTML": html.String(), "JUnit": suite.Cases[1].Failure.Details,
	} {
		for _, detail := range []string{
			"original-dialog", "consult-dialog", "peer-dialog", "target-dialog",
			"REFER acceptance: 202", "Final NOTIFY sipfrag: 200", "Confirmed on both sides",
			"RTP received by peer", "Audible", "8 non-silent / 11 audio packets",
			"RTP received by target", "Silent", "0 non-silent / 9 audio packets",
			"Original dialog BYE cleanup: Closed", "Consultation dialog BYE cleanup: Not confirmed closed",
			"Target received only silent RTP",
		} {
			if !strings.Contains(output, detail) {
				t.Errorf("%s missing %q", label, detail)
			}
		}
	}
}

func TestResumeAudioEvidenceIsDirectionalInReports(t *testing.T) {
	var r runReport
	err := json.Unmarshal([]byte(`{
		"scenarioId": "lab",
		"result": "FAIL",
		"execution": "completed",
		"callChecks": [{
			"rule": "LINK caller -> receiver BY TOKEN TO 200 RESUME-AUDIO <= 1500ms",
			"passed": false, "calls": 1, "passedCalls": 0,
			"links": [{
				"outboundCallId": "caller-dialog", "outboundInstance": "caller",
				"inboundCallId": "receiver-dialog", "inboundInstance": "receiver",
				"target": "200", "elapsedMs": 30, "passed": false,
				"outboundAudio": {"status": "audible", "windows": 1, "audioPackets": 4, "nonSilentPackets": 3},
				"inboundAudio": {"status": "audible", "windows": 1, "audioPackets": 12, "nonSilentPackets": 9},
				"outboundResume": {
					"status": "recovered", "holdOffer": "sendonly", "holdAnswer": "recvonly",
					"resumeOffer": "sendrecv", "resumeAnswer": "sendrecv", "elapsedMs": 0, "limitMs": 1500
				},
				"inboundResume": {
					"status": "late", "holdOffer": "inactive", "holdAnswer": "inactive",
					"resumeOffer": "sendrecv", "resumeAnswer": "sendrecv", "elapsedMs": 1620, "limitMs": 1500
				}
			}]
		}]
	}`), &r)
	if err != nil {
		t.Fatal(err)
	}
	var text, page, junit bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&page, nil); err != nil {
		t.Fatal(err)
	}
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Cases []junitCase `xml:"testcase"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Cases) != 2 || suite.Cases[1].Failure == nil {
		t.Fatalf("JUnit omitted the failed LINK rule: %s", &junit)
	}

	for _, output := range []struct{ name, content string }{
		{"text", text.String()}, {"HTML", html.UnescapeString(page.String())}, {"JUnit", suite.Cases[1].Failure.Details},
	} {
		t.Run(output.name, func(t *testing.T) {
			for _, want := range []string{
				`Resume audio to outbound leg ("receiver" → "caller"): Recovered · Hold SDP (offer / answer): sendonly / recvonly`,
				`Resume audio to inbound leg ("caller" → "receiver"): Recovered late · Hold SDP (offer / answer): inactive / inactive`,
				"Resume SDP (offer / answer): sendrecv / sendrecv",
				"Local resume ACK to third non-silent packet: 0 ms",
				"Local resume ACK to third non-silent packet: 1620 ms",
				"Recovery limit: 1500 ms",
				`Post-resume audio to outbound leg ("receiver" → "caller"): Audible · Windows: 1 · Best window: 3 non-silent / 4 audio packets`,
				`Post-resume audio to inbound leg ("caller" → "receiver"): Audible · Windows: 1 · Best window: 9 non-silent / 12 audio packets`,
			} {
				if !strings.Contains(output.content, want) {
					t.Errorf("missing %q", want)
				}
			}
		})
	}
	if strings.Contains(page.String(), "Routing and header checks") {
		t.Error("HTML shows routing checks for a legacy LINK sample")
	}
}

func TestRoutingHeaderEvidenceIsDiagnosableInReports(t *testing.T) {
	var r runReport
	if err := json.Unmarshal([]byte(`{
		"scenarioId": "lab", "result": "FAIL", "execution": "completed",
		"callChecks": [
			{
				"rule": "LINK caller -> receiver BY TOKEN TO 4002 WHERE RX HISTORY-INFO FIRST 4001; TX PRIVACY ABSENT",
				"passed": true, "calls": 1, "passedCalls": 1,
				"links": [{
					"outboundCallId": "sent-1", "outboundInstance": "caller",
					"inboundCallId": "received-1", "inboundInstance": "receiver", "target": "4002", "passed": true,
					"routingChecks": [
						{"direction": "received", "field": "HISTORY-INFO", "operator": "FIRST", "expected": "4001", "observed": ["4001", "4002"], "status": "matched", "passed": true},
						{"direction": "sent", "field": "PRIVACY", "operator": "ABSENT", "status": "matched", "passed": true}
					]
				}]
			},
			{
				"rule": "LINK caller -> receiver BY TOKEN WHERE RX FROM SAME; RX P-ASSERTED-IDENTITY PRESENT; TX DIVERSION PRESENT; RX PRIVACY ABSENT",
				"passed": false, "calls": 1,
				"links": [{
					"outboundCallId": "sent-2", "outboundInstance": "caller",
					"inboundCallId": "received-2", "inboundInstance": "receiver", "target": "4002", "passed": false,
					"routingChecks": [
						{"direction": "received", "field": "FROM", "operator": "SAME", "observed": ["receiver-user"], "compared": ["<caller>"], "status": "mismatch"},
						{"direction": "received", "field": "P-ASSERTED-IDENTITY", "operator": "PRESENT", "status": "missing"},
						{"direction": "sent", "field": "DIVERSION", "operator": "PRESENT", "status": "malformed"},
						{"direction": "received", "field": "PRIVACY", "operator": "ABSENT", "observed": ["id"], "status": "unexpected"}
					]
				}]
			},
			{
				"rule": "LINK caller -> receiver BY TOKEN WHERE RX DIVERSION ABSENT",
				"passed": false, "calls": 1,
				"links": [{
					"outboundCallId": "sent-3", "outboundInstance": "caller",
					"inboundCallId": "received-3", "inboundInstance": "receiver", "target": "4002", "passed": false,
					"routingChecks": [
						{"direction": "received", "field": "DIVERSION", "operator": "ABSENT", "status": "unavailable"}
					]
				}]
			}
		]
	}`), &r); err != nil {
		t.Fatal(err)
	}
	var text, page, junit bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&page, nil); err != nil {
		t.Fatal(err)
	}
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Cases    []junitCase `xml:"testcase"`
		Failures int         `xml:"failures,attr"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Cases) != 4 || suite.Failures != 2 || suite.Cases[1].Failure != nil ||
		suite.Cases[2].Failure == nil || suite.Cases[3].Failure == nil {
		t.Fatalf("JUnit did not retain the verdict of each LINK rule: %s", &junit)
	}
	for _, sample := range []struct {
		name, details string
		want          []string
	}{
		{"matched", suite.Cases[1].SystemOut, []string{
			`RX HISTORY-INFO FIRST · Matched · Expected: "4001" · Observed RX: ["4001" "4002"]`,
			`TX PRIVACY ABSENT · Matched · Observed TX: Field absent`,
		}},
		{"failed", suite.Cases[2].Failure.Details, []string{
			`RX FROM SAME · Value mismatch · Observed RX: ["receiver-user"] · Compared TX: ["<caller>"]`,
			"RX P-ASSERTED-IDENTITY PRESENT · Field absent",
			"TX DIVERSION PRESENT · Malformed field",
			`RX PRIVACY ABSENT · Unexpected field · Observed RX: ["id"]`,
		}},
		{"unavailable", suite.Cases[3].Failure.Details, []string{
			"RX DIVERSION ABSENT · Not captured",
		}},
	} {
		for _, output := range []struct{ name, content string }{
			{"text", text.String()}, {"HTML", html.UnescapeString(page.String())}, {"JUnit", sample.details},
		} {
			t.Run(sample.name+"/"+output.name, func(t *testing.T) {
				for _, want := range sample.want {
					if !strings.Contains(output.content, want) {
						t.Errorf("missing evidence %q", want)
					}
				}
			})
		}
	}
	if !strings.Contains(page.String(), "&lt;caller&gt;") || strings.Contains(page.String(), "<caller>") {
		t.Error("HTML did not escape the compared value")
	}
}

func TestExpectRingGroupUsesTheSharedRule(t *testing.T) {
	const arguments = `"caller" BY TOKEN WINNER "Desk A" TO 200 WITH "Desk B" TO 201 WITH "Desk C" TO 202 <= 500ms`
	var options testOptions
	if err := options.setFlag("--expect-ringgroup", arguments); err != nil {
		t.Fatal(err)
	}
	result := sipcheck.NewTracker(options.expectations, false).Finish("completed", "", nil)
	if result.Passed || len(result.CallChecks) != 1 || result.CallChecks[0].Rule != "RINGGROUP "+arguments {
		t.Fatalf("a run without ring group evidence should fail the ring group rule: %+v", result)
	}
}

func TestExpectRingGroupRejectsRulesWithoutAnotherBranch(t *testing.T) {
	var options testOptions
	err := options.setFlag("--expect-ringgroup", `caller BY TOKEN WINNER "Desk A" TO 200`)
	if err == nil || !strings.HasPrefix(err.Error(), "--expect-ringgroup:") {
		t.Fatalf("expected a ring group flag error for a missing WITH branch, got %v", err)
	}
}

func TestRingGroupCleanupEvidenceIsDistinctInReports(t *testing.T) {
	var r runReport
	err := json.Unmarshal([]byte(`{
		"scenarioId": "lab",
		"result": "FAIL",
		"execution": "completed",
		"callChecks": [{
			"rule": "RINGGROUP caller BY TOKEN WINNER desk-a TO 200 WITH desk-b TO 201 WITH desk-c TO 202 WITH desk-d TO 203 <= 500ms",
			"passed": false, "calls": 1, "passedCalls": 0,
			"failures": [{
				"callId": "caller-dialog", "instance": "caller", "step": "Caller 2xx / ACK",
				"reason": "Caller ACK was not observed"
			}],
			"ringGroups": [{
				"caller": "caller", "outboundCallId": "caller-dialog", "callerConfirmed": false,
				"passed": false, "ringSkewMs": 0, "limitMs": 500,
				"branches": [
					{"instance": "desk-a", "number": "200", "callId": "winner-dialog", "winner": true, "ringing": true, "finalCode": 200, "inviteAck": true, "status": "winner"},
					{"instance": "desk-b", "number": "201", "callId": "cancel-dialog", "winner": false, "ringing": true, "finalCode": 487, "inviteAck": true, "cancelCode": 200, "status": "cancelled"},
					{"instance": "desk-c", "number": "202", "callId": "late-dialog", "winner": false, "ringing": true, "finalCode": 202, "inviteAck": true, "byeCode": 200, "status": "late-closed"},
					{"instance": "desk-d <trunk>", "number": "203", "observedNumber": "903", "callId": "wrong-dialog", "winner": false, "ringing": true, "inviteAck": false, "status": "wrong-target"}
				]
			}]
		}]
	}`), &r)
	if err != nil {
		t.Fatal(err)
	}
	var text, page, junit bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&page, nil); err != nil {
		t.Fatal(err)
	}
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Cases []junitCase `xml:"testcase"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Cases) != 2 || suite.Cases[1].Failure == nil {
		t.Fatalf("JUnit omitted the failed ring group rule: %s", &junit)
	}

	for _, output := range []struct{ name, content string }{
		{"text", text.String()}, {"HTML", html.UnescapeString(page.String())}, {"JUnit", suite.Cases[1].Failure.Details},
	} {
		t.Run(output.name, func(t *testing.T) {
			for _, want := range []string{
				"caller-dialog", "Caller confirmation (2xx / ACK): Not confirmed", "Caller ACK was not observed",
				"Ring skew: 0 ms", "Skew limit: 500 ms",
				"winner-dialog", "Expected winner", "cancel-dialog", "cancelled", "INVITE final: 487", "CANCEL response: 200",
				"late-dialog", "late-closed", "INVITE final: 202", "BYE response: 200",
				"wrong-dialog", "wrong-target", "desk-d <trunk>", "Expected number", "Observed number", "903", "INVITE ACK: Not observed",
			} {
				if !strings.Contains(output.content, want) {
					t.Errorf("missing %q", want)
				}
			}
		})
	}
	if strings.Contains(page.String(), "desk-d <trunk>") {
		t.Error("HTML did not escape the ring group branch name")
	}
}

func TestExpectPRACKUsesTheSharedRule(t *testing.T) {
	const arguments = `RX INVITE=183 ON "Caller" <= 1000ms`
	var options testOptions
	if err := options.setFlag("--expect-prack", arguments); err != nil {
		t.Fatal(err)
	}
	result := sipcheck.NewTracker(options.expectations, false).Finish("completed", "", nil)
	if result.Passed || len(result.CallChecks) != 1 || result.CallChecks[0].Rule != "PRACK "+arguments {
		t.Fatalf("a run without reliable provisional evidence should fail the PRACK rule: %+v", result)
	}
}

func TestPRACKEvidenceIsDiagnosableInReports(t *testing.T) {
	const receivedRule = `PRACK RX INVITE=183 ON "Caller" <= 1000ms`
	const sentRule = `PRACK TX INVITE=180 ON "Receiver"`
	var r runReport
	if err := json.Unmarshal([]byte(`{
		"scenarioId": "lab",
		"result": "FAIL",
		"execution": "completed",
		"callChecks": [
			{
				"rule": "PRACK RX INVITE=183 ON \"Caller\" <= 1000ms",
				"passed": true, "calls": 1, "passedCalls": 1, "failures": [],
				"pracks": [{
					"instance": "Caller", "callId": "received-dialog", "toTag": "early<caller>",
					"direction": "received", "provisionalCode": 183, "rseq": 711, "inviteCSeq": 42,
					"rackRSeq": 711, "rackCSeq": 42, "rackMethod": "INVITE", "prackCode": 200,
					"retransmissions": 2, "elapsedMs": 0, "limitMs": 1000, "status": "acknowledged"
				}]
			},
			{
				"rule": "PRACK TX INVITE=180 ON \"Receiver\"",
				"passed": false, "calls": 1, "passedCalls": 0, "failures": [],
				"pracks": [{
					"instance": "Receiver", "callId": "sent-dialog", "toTag": "early-receiver",
					"direction": "sent", "provisionalCode": 180, "rseq": 322, "inviteCSeq": 24,
					"rackRSeq": 321, "rackCSeq": 0, "rackMethod": "INVITE", "prackCode": 481,
					"retransmissions": 0, "status": "invalid-rack"
				}]
			}
		]
	}`), &r); err != nil {
		t.Fatal(err)
	}
	var text, page, junit bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&page, nil); err != nil {
		t.Fatal(err)
	}
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Cases []junitCase `xml:"testcase"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Cases) != 3 || suite.Cases[1].Name != receivedRule || suite.Cases[1].Failure != nil ||
		suite.Cases[2].Name != sentRule || suite.Cases[2].Failure == nil {
		t.Fatalf("incorrect JUnit case names or verdicts: %s", &junit)
	}
	for _, sample := range []struct {
		name, junitDetails string
		fields             []string
	}{
		{"received", suite.Cases[1].SystemOut, []string{
			"received-dialog", "early<caller>", "received INVITE 183", "INVITE CSeq: 42", "RSeq: 711",
			"RAck: 711 42 INVITE", "PRACK response: 200", "acknowledged",
			"Provisional retransmissions: 2", "Elapsed: 0 ms", "Limit: 1000 ms",
		}},
		{"sent", suite.Cases[2].Failure.Details, []string{
			"sent-dialog", "early-receiver", "sent INVITE 180", "INVITE CSeq: 24", "RSeq: 322",
			"RAck: 321 0 INVITE", "PRACK response: 481", "invalid-rack", "Provisional retransmissions: 0",
		}},
	} {
		for _, output := range []struct{ name, content string }{
			{"text", text.String()}, {"HTML", html.UnescapeString(page.String())}, {"JUnit", sample.junitDetails},
		} {
			t.Run(sample.name+"/"+output.name, func(t *testing.T) {
				for _, want := range sample.fields {
					if !strings.Contains(output.content, want) {
						t.Errorf("missing %q", want)
					}
				}
			})
		}
	}
	if strings.Contains(suite.Cases[2].Failure.Details, "Elapsed:") || strings.Contains(suite.Cases[2].Failure.Details, "Limit:") {
		t.Error("JUnit reported timing that was not observed or requested")
	}
	if strings.Contains(page.String(), "early<caller>") {
		t.Error("HTML did not escape the To-tag")
	}
}

func TestExpectSessionUsesTheSharedRule(t *testing.T) {
	const arguments = `TX INVITE ON caller REFRESH UPDATE CYCLES 1 RETRY422`
	var options testOptions
	if err := options.setFlag("--expect-session", arguments); err != nil {
		t.Fatal(err)
	}
	result := sipcheck.NewTracker(options.expectations, false).Finish("completed", "", nil)
	if result.Passed || len(result.CallChecks) != 1 || result.CallChecks[0].Rule != `SESSION TX INVITE ON "caller" REFRESH UPDATE RETRY422` {
		t.Fatalf("a run without INVITE evidence should fail the SESSION rule: %+v", result)
	}
}

func TestSessionTimerEvidenceIsDiagnosableInReports(t *testing.T) {
	const refreshRule = "SESSION TX INVITE ON caller REFRESH UPDATE CYCLES 1 RETRY422"
	const expiryRule = "SESSION RX INVITE ON receiver EXPIRES"
	const missingRule = "SESSION RX INVITE ON receiver REFRESH INVITE"
	var r runReport
	if err := json.Unmarshal([]byte(`{
		"scenarioId": "lab", "result": "FAIL", "execution": "completed",
		"callChecks": [
			{
				"rule": "SESSION TX INVITE ON caller REFRESH UPDATE CYCLES 1 RETRY422",
				"passed": true, "calls": 1, "passedCalls": 1, "failures": [],
				"sessions": [{
					"instance": "caller", "callId": "timer-dialog", "toTag": "confirmed<caller>", "direction": "sent",
					"sessionExpires": 90, "initialRefresher": "uas", "rejects422": 1, "minSE": 90, "cycles": 1,
					"expired": false, "status": "refreshed", "refreshes": [{
						"method": "UPDATE", "direction": "received", "cseq": 43, "responseCode": 200,
						"elapsedMs": 0, "deadlineMs": 90000, "sessionExpires": 120, "refresher": "uas", "status": "refreshed"
					}]
				}]
			},
			{
				"rule": "SESSION RX INVITE ON receiver EXPIRES", "passed": true, "calls": 1, "passedCalls": 1, "failures": [],
				"sessions": [{
					"instance": "receiver", "callId": "expired-dialog", "direction": "received",
					"sessionExpires": 90, "initialRefresher": "uac", "rejects422": 0, "cycles": 0,
					"byeCode": 200, "byeElapsedMs": 90320, "expired": true, "status": "expired"
				}]
			},
			{
				"rule": "SESSION RX INVITE ON receiver REFRESH INVITE", "passed": false, "calls": 1, "passedCalls": 0, "failures": [],
				"sessions": [{
					"instance": "receiver", "callId": "missing-dialog", "direction": "received",
					"sessionExpires": 90, "initialRefresher": "uas", "rejects422": 0, "cycles": 0,
					"expired": false, "status": "missing-response", "refreshes": [{
						"method": "INVITE", "direction": "sent", "cseq": 7, "status": "missing-response"
					}]
				}]
			}
		]
	}`), &r); err != nil {
		t.Fatal(err)
	}
	var text, page, junit bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&page, nil); err != nil {
		t.Fatal(err)
	}
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Cases []junitCase `xml:"testcase"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Cases) != 4 || suite.Cases[1].Name != refreshRule || suite.Cases[1].Failure != nil ||
		suite.Cases[2].Name != expiryRule || suite.Cases[2].Failure != nil ||
		suite.Cases[3].Name != missingRule || suite.Cases[3].Failure == nil {
		t.Fatalf("incorrect JUnit case names or verdicts: %s", &junit)
	}
	for _, sample := range []struct {
		name, junitDetails string
		fields             []string
	}{
		{"refresh", suite.Cases[1].SystemOut, []string{
			"timer-dialog", "confirmed<caller>", "Initial INVITE: sent INVITE", "Initial Session-Expires: 90 s",
			"Initial refresher: Peer (uas)", "422 responses: 1", "Min-SE: 90 s", "Completed refresh cycles: 1",
			"refreshed", "received UPDATE", "CSeq: 43", "Final response: 200", "Refresh elapsed: 0 ms",
			"Refresh deadline: 90000 ms", "Refresh Session-Expires: 120 s", "Refresher: Local (uas)",
		}},
		{"expiry", suite.Cases[2].SystemOut, []string{
			"expired-dialog", "Initial INVITE: received INVITE", "Initial refresher: Peer (uac)",
			"Session expiry: observed", "BYE response: 200", "Expiry BYE elapsed: 90320 ms",
		}},
		{"no response", suite.Cases[3].Failure.Details, []string{
			"missing-dialog", "Initial refresher: Local (uas)", "sent INVITE", "CSeq: 7", "missing-response",
		}},
	} {
		for _, output := range []struct{ name, content string }{
			{"text", text.String()}, {"HTML", html.UnescapeString(page.String())}, {"JUnit", sample.junitDetails},
		} {
			t.Run(sample.name+"/"+output.name, func(t *testing.T) {
				for _, want := range sample.fields {
					if !strings.Contains(output.content, want) {
						t.Errorf("missing %q", want)
					}
				}
			})
		}
	}
	missingDetails := suite.Cases[3].Failure.Details
	for _, field := range []string{"Final response:", "Refresh elapsed:", "Refresh deadline:", "Min-SE:", "BYE response:", "Expiry BYE elapsed:"} {
		if strings.Contains(missingDetails, field) {
			t.Errorf("JUnit reports unobserved evidence: %s", field)
		}
	}
	if strings.Contains(page.String(), "confirmed<caller>") {
		t.Error("HTML did not escape the To-tag")
	}
}

func TestNATReportDistinguishesDirectionalRTPMismatchFromNoMeasurement(t *testing.T) {
	var r runReport
	if err := json.Unmarshal([]byte(`{
		"scenarioId": "lab", "result": "FAIL", "execution": "completed",
		"callChecks": [{
			"rule": "LINK caller -> receiver BY TOKEN TO 4200 NAT",
			"passed": false, "calls": 2, "passedCalls": 0,
			"failures": [{
				"callId": "dial-in", "instance": "handset", "step": "NAT two-way audio",
				"reason": "handset received no G.711 RTP from the expected source"
			}],
			"nats": [{
				"outboundCallId": "dial-out", "outboundInstance": "caller <desk>",
				"inboundCallId": "dial-in", "inboundInstance": "handset", "status": "audio-failed", "passed": false,
				"registration": {"callId": "reg", "contact": "sip:handset@10.0.0.7:5060;transport=udp",
					"sentBy": "10.0.0.7:5060", "localSocket": "0.0.0.0:43117", "mapped": "198.51.100.8:62000", "status": "translated"},
				"outboundMedia": {"audio": {"status": "audible", "windows": 1, "audioPackets": 8, "nonSilentPackets": 7},
					"expectedSource": "192.0.2.20:40000", "unexpectedPackets": 0},
				"inboundMedia": {"audio": {"status": "no-rtp", "windows": 1, "audioPackets": 0, "nonSilentPackets": 0},
					"expectedSource": "[2001:db8::20]:40002", "unexpectedSource": "[2001:db8::21]:49002", "unexpectedPackets": 4}
			}, {
				"outboundCallId": "unproven-out", "outboundInstance": "caller", "inboundInstance": "handset",
				"status": "translation-unproven", "passed": false,
				"registration": {"callId": "unchanged-register", "sentBy": "10.0.0.7:5060", "mapped": "10.0.0.7:5060", "status": "unchanged"}
			}]
		}]
	}`), &r); err != nil {
		t.Fatal(err)
	}
	var text, page, junit bytes.Buffer
	if err := r.writeOutput(&text, false); err != nil {
		t.Fatal(err)
	}
	if err := r.writeHTML(&page, nil); err != nil {
		t.Fatal(err)
	}
	if err := r.writeJUnit(&junit); err != nil {
		t.Fatal(err)
	}
	for _, output := range []struct{ name, content string }{
		{"text", text.String()}, {"HTML", html.UnescapeString(page.String())},
	} {
		t.Run(output.name, func(t *testing.T) {
			for _, want := range []string{
				"Two-way audio not verified",
				`Outbound leg "caller <desk>" (Call-ID "dial-out") → inbound leg "handset" (Call-ID "dial-in")`,
				`Receiver REGISTER: Address translated · Call-ID "reg" · Contact: "sip:handset@10.0.0.7:5060;transport=udp"`,
				"Via sent-by: 10.0.0.7:5060 · Local UDP socket: 0.0.0.0:43117 · Mapped address: 198.51.100.8:62000",
				`Audio to outbound leg ("handset" → "caller <desk>"): Audible · Windows: 1 · Best window: 7 non-silent / 8 audio packets · Expected RTP source: 192.0.2.20:40000 · Unexpected RTP packets: 0`,
				`Audio to inbound leg ("caller <desk>" → "handset"): No RTP · Windows: 1 · Best window: 0 non-silent / 0 audio packets · Expected RTP source: [2001:db8::20]:40002 · Unexpected RTP source: [2001:db8::21]:49002 · Unexpected RTP packets: 4`,
				"NAT translation not proven",
				`Receiver REGISTER: Address unchanged · Call-ID "unchanged-register"`,
				`Audio to inbound leg ("caller" → "handset"): Not measured · Unexpected RTP packets: Not measured`,
			} {
				if !strings.Contains(output.content, want) {
					t.Errorf("missing evidence %q", want)
				}
			}
		})
	}
	if strings.Contains(page.String(), "caller <desk>") {
		t.Error("HTML did not escape the caller instance")
	}
	var suite struct {
		Cases []junitCase `xml:"testcase"`
	}
	if err := xml.Unmarshal(junit.Bytes(), &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Cases) != 2 || suite.Cases[1].Failure == nil ||
		!strings.Contains(suite.Cases[1].Failure.Details, "handset received no G.711 RTP from the expected source") {
		t.Fatalf("JUnit did not retain the NAT failure diagnosis: %s", &junit)
	}
}
