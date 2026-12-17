package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	appexecution "teleflow/internal/app/execution"
	executionports "teleflow/internal/core/execution/ports"
	"teleflow/internal/core/execution/rtpquality"
)

type callArtifactRecord struct {
	ScenarioID, SIPCallID, Result, Reason, LogRunID, FromUser, ToUser  string
	FinalCode, Messages                                                int
	Answered, ACKObserved, RTPMeasured, RTPObserved, NormalTermination bool
}

func callSIPFixture(call, direction, method, branch, fromTag, toTag string, seq uint32, code int) map[string]any {
	kind, startLine := "request", method+" sip:600@localhost SIP/2.0"
	if code != 0 {
		kind, startLine = "response", fmt.Sprintf("SIP/2.0 %d Fixture", code)
	}
	toHeader := "<sip:600@localhost>"
	if toTag != "" {
		toHeader += ";tag=" + toTag
	}
	raw := fmt.Sprintf("%s\r\nVia: SIP/2.0/UDP 127.0.0.1;branch=z9hG4bK-%s\r\nFrom: <sip:100@localhost>;tag=%s\r\nTo: %s\r\nCall-ID: %s\r\nCSeq: %d %s\r\nAuthorization: artifact-secret\r\nContent-Length: 0\r\n\r\n",
		startLine, branch, fromTag, toHeader, call, seq, method)
	msg := map[string]any{
		"direction": direction, "messageType": kind, "method": method,
		"callId": call, "from": "100", "to": "600", "cseq": seq, "branch": "z9hG4bK-" + branch, "fromTag": fromTag,
		"raw": raw,
	}
	if code != 0 {
		msg["responseCode"] = code
	}
	if toTag != "" {
		msg["toTag"] = toTag
		if code == 0 {
			msg["inDialog"] = true
		}
	}
	return map[string]any{
		"source": "sip", "timestamp": int64(1735689600000) + int64(seq),
		"instanceId": "trunk", "instanceLabel": "Lab trunk", "sipMessage": msg,
	}
}

func callRTPFixture(call, fromTag, toTag, direction string, received int) map[string]any {
	return map[string]any{
		"instanceId": "trunk", "callId": "logical-call", "sipCallId": call, "sipFromTag": fromTag, "sipToTag": toTag,
		"sipLegDirection": direction, "rtpQuality": rtpquality.Sample{Received: received},
	}
}

func TestCallArtifactDoesNotCombineUnrelatedLifecycleEvidence(t *testing.T) {
	const id = "wire-call"
	sip := func(direction, method, branch, from, to string, seq uint32, code int) map[string]any {
		return callSIPFixture(id, direction, method, branch, from, to, seq, code)
	}
	invite := sip("sent", "INVITE", "invite-branch", "caller", "", 10, 0)
	answer := sip("received", "INVITE", "invite-branch", "caller", "callee", 10, 202)
	ack := sip("sent", "ACK", "ack-branch", "caller", "callee", 10, 0)
	bye := sip("received", "BYE", "bye-branch", "callee", "caller", 1, 0)
	byeOK := sip("sent", "BYE", "bye-branch", "callee", "caller", 1, 200)
	wrongInstanceACK := sip("sent", "ACK", "ack-branch", "caller", "callee", 10, 0)
	wrongInstanceACK["instanceId"] = "another-trunk"
	logicalOnlyRTP := callRTPFixture("", "caller", "callee", "sent", 20)
	logicalOnlyRTP["callId"] = id
	selected := func(tag string) map[string]any {
		return map[string]any{"dialogSelected": true, "sipCallId": id, "instanceId": "trunk",
			"sipFromTag": "caller", "sipToTag": tag, "sipInviteCSeq": uint32(10)}
	}
	forkCleanup := []map[string]any{
		sip("received", "INVITE", "invite-branch", "caller", "fork", 10, 200),
		sip("sent", "ACK", "fork-ack", "caller", "fork", 10, 0),
		sip("sent", "BYE", "fork-bye", "caller", "fork", 11, 0),
		sip("received", "BYE", "fork-bye", "caller", "fork", 11, 200),
	}
	mirror := func(direction, method, branch, from, to string, seq uint32, code int) map[string]any {
		event := sip(direction, method, branch, from, to, seq, code)
		event["instanceId"] = "receiver"
		return event
	}

	for _, tt := range []struct {
		name                             string
		events                           []map[string]any
		result                           string
		code                             int
		ack, measured, media, terminated bool
	}{
		{"answer only", []map[string]any{answer}, "incomplete", 202, false, false, false, false},
		{"ACK only", []map[string]any{answer, ack}, "incomplete", 202, true, false, false, false},
		{"missing ACK even when BYE completes", []map[string]any{answer, bye, byeOK}, "incomplete", 202, false, false, false, true},
		{"fork cleanup cannot replace the selected leg with missing BYE", append([]map[string]any{answer, selected("callee"), ack}, forkCleanup...), "incomplete", 202, true, false, false, false},
		{"fork cleanup cannot hide zero RTP measured on the selected leg", append([]map[string]any{
			answer, selected("callee"), ack, callRTPFixture(id, "caller", "callee", "sent", 0), bye, byeOK,
		}, forkCleanup...), "incomplete", 202, true, true, false, true},
		{"remote BYE completes without an RTP measurement", []map[string]any{answer, ack, bye, byeOK}, "passed", 202, true, false, false, true},
		{"RTP measured with zero valid packets", []map[string]any{answer, ack, callRTPFixture(id, "caller", "callee", "sent", 0), bye, byeOK}, "incomplete", 202, true, true, false, true},
		{"unmeasured peer cannot hide zero packets measured on the same dialog", []map[string]any{
			mirror("received", "INVITE", "invite-branch", "caller", "", 10, 0),
			answer, mirror("sent", "INVITE", "invite-branch", "caller", "callee", 10, 202),
			ack, mirror("received", "ACK", "ack-branch", "caller", "callee", 10, 0),
			callRTPFixture(id, "caller", "callee", "sent", 0),
			bye, mirror("sent", "BYE", "bye-branch", "callee", "caller", 1, 0),
			byeOK, mirror("received", "BYE", "bye-branch", "callee", "caller", 1, 200),
		}, "incomplete", 202, true, true, false, true},
		{"logical call ID cannot correlate RTP", []map[string]any{answer, ack, logicalOnlyRTP, bye, byeOK}, "passed", 202, true, false, false, true},
		{"ACK on another instance", []map[string]any{answer, wrongInstanceACK, bye, byeOK}, "incomplete", 202, false, false, false, true},
		{"2xx ACK and BYE on different answered forks", []map[string]any{
			answer, selected("callee"), sip("received", "INVITE", "invite-branch", "caller", "fork", 10, 200), ack,
			sip("received", "BYE", "fork-bye", "fork", "caller", 1, 0), sip("sent", "BYE", "fork-bye", "fork", "caller", 1, 200),
			callRTPFixture(id, "caller", "fork", "sent", 20),
		}, "incomplete", 202, true, false, false, false},
		{"fork with its own complete lifecycle", []map[string]any{
			answer, sip("received", "INVITE", "invite-branch", "caller", "fork", 10, 200), selected("fork"),
			sip("sent", "ACK", "fork-ack", "caller", "fork", 10, 0),
			sip("sent", "BYE", "fork-bye", "caller", "fork", 11, 0), sip("received", "BYE", "fork-bye", "caller", "fork", 11, 200),
			callRTPFixture(id, "caller", "fork", "sent", 20),
		}, "passed", 200, true, true, true, true},
		{"BYE response uses another CSeq or transaction", []map[string]any{
			answer, ack, bye, sip("sent", "BYE", "bye-branch", "callee", "caller", 2, 200),
			sip("sent", "BYE", "other-branch", "callee", "caller", 1, 200),
		}, "incomplete", 202, true, false, false, false},
		{"BYE is rejected", []map[string]any{answer, ack, bye, sip("sent", "BYE", "bye-branch", "callee", "caller", 1, 481)}, "incomplete", 202, true, false, false, false},
		{"response without BYE request", []map[string]any{answer, ack, byeOK}, "incomplete", 202, true, false, false, false},
		{"re-INVITE does not provide ACK to initial answer", []map[string]any{
			answer, sip("sent", "INVITE", "refresh", "caller", "callee", 11, 0), sip("received", "INVITE", "refresh", "caller", "callee", 11, 200),
			sip("sent", "ACK", "refresh-ack", "caller", "callee", 11, 0), bye, byeOK,
		}, "incomplete", 202, false, false, false, true},
		{"re-INVITE success cannot replace initial rejection", []map[string]any{
			sip("received", "INVITE", "invite-branch", "caller", "callee", 10, 486),
			sip("sent", "INVITE", "refresh", "caller", "callee", 11, 0), sip("received", "INVITE", "refresh", "caller", "callee", 11, 200),
			sip("sent", "ACK", "refresh-ack", "caller", "callee", 11, 0), bye, byeOK,
		}, "failed", 486, false, false, false, false},
		{"2xx on unrelated INVITE transaction", []map[string]any{
			sip("received", "INVITE", "different", "caller", "callee", 10, 200), ack, bye, byeOK,
		}, "incomplete", 0, false, false, false, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "calls.ndjson")
			trace := &callTrace{}
			trace.observe(invite)
			for _, event := range tt.events {
				trace.observe(event)
			}
			if err := (&runReport{}).writeCallDiagnostics(trace, path); err != nil {
				t.Fatal(err)
			}
			var row callArtifactRecord
			if err := json.Unmarshal(readReportFixture(t, path), &row); err != nil {
				t.Fatal(err)
			}
			answered := tt.code >= 200 && tt.code < 300
			if row.SIPCallID != id || row.Result != tt.result || row.FinalCode != tt.code || row.Answered != answered ||
				row.ACKObserved != tt.ack || row.RTPMeasured != tt.measured || row.RTPObserved != tt.media || row.NormalTermination != tt.terminated {
				t.Fatalf("got %+v; want %s, final=%d answer=%t ACK=%t RTP measured=%t observed=%t BYE/2xx=%t",
					row, tt.result, tt.code, answered, tt.ack, tt.measured, tt.media, tt.terminated)
			}
		})
	}
}

func TestCallArtifactDoesNotGuessAnUnobservedForkSelection(t *testing.T) {
	for _, selected := range []bool{false, true} {
		name := "unknown selection in spill"
		if selected {
			name = "engine selection in spill"
		}
		t.Run(name, func(t *testing.T) {
			trace := &callTrace{}
			defer trace.close()
			for i := range reportCallLimit {
				trace.observe(callSIPFixture(fmt.Sprintf("seed-%d", i), "sent", "INVITE", "invite", "caller", "", 1, 0))
			}
			const id = "spilled-fork"
			sip := func(direction, method, branch, to string, seq uint32, code int) {
				trace.observe(callSIPFixture(id, direction, method, branch, "caller", to, seq, code))
			}
			sip("sent", "INVITE", "invite", "", 1, 0)
			sip("received", "INVITE", "invite", "winner", 1, 202)
			sip("received", "INVITE", "invite", "loser", 1, 200)
			sip("sent", "ACK", "ack", "winner", 1, 0)
			sip("sent", "ACK", "fork-ack", "loser", 1, 0)
			sip("sent", "BYE", "fork-bye", "loser", 2, 0)
			sip("received", "BYE", "fork-bye", "loser", 2, 200)
			if selected {
				trace.observe(map[string]any{"dialogSelected": true, "sipCallId": id, "sipFromTag": "caller",
					"sipToTag": "winner", "sipInviteCSeq": uint32(1)})
			}
			found := false
			_, err := trace.collect(func(call *capturedCall) error {
				if call.ID == id {
					found = true
					if call.Status() != "incomplete" || call.ForkSelectionUnknown == selected ||
						call.NormalTermination || call.ACKObserved != selected || !call.Answered {
						t.Errorf("cleanup fork replaced selected evidence: %+v", call.CallLadder)
					}
				}
				return nil
			})
			if !found || err != nil {
				t.Fatalf("did not retrieve the spilled fork: found=%t error=%v", found, err)
			}
		})
	}
}

func TestCallArtifactExportsAllCallsAndUnsampledVerdictFailures(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "calls.ndjson")
	var out, stderr bytes.Buffer
	command := newCLI(&out, &stderr)
	command.newRunner = func(_ executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			emit := func(call, direction, method, branch, toTag string, cseq uint32, code int) {
				r.emit(appexecution.EventActionLog, callSIPFixture(call, direction, method, branch, "caller", toTag, cseq, code))
			}
			for i := 1; i <= 505; i++ {
				call := fmt.Sprintf("call-%03d", i)
				emit(call, "sent", "INVITE", "invite-branch", "", 1, 0)
				emit(call, "received", "INVITE", "invite-branch", "callee", 1, 200)
				if i <= 490 || i >= 501 && i <= 503 {
					emit(call, "sent", "ACK", "ack-branch", "callee", 1, 0)
					if i == 501 || i == 502 {
						packets := 0
						if i == 501 {
							packets = 12
						}
						r.emit(appexecution.EventRTPQuality, callRTPFixture(call, "caller", "callee", "sent", packets))
					}
					if i != 503 {
						emit(call, "sent", "BYE", "bye-branch", "callee", 2, 0)
						emit(call, "received", "BYE", "bye-branch", "callee", 2, 200)
					}
				}
			}
			emit("registration", "sent", "REGISTER", "reg-branch", "", 1, 0)
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	code := command.execute([]string{"run", "lab", "--db", filepath.Join(dir, "scenarios.db"),
		"--no-log-db", "--expect-call", "TX INVITE -> RX INVITE=200 -> TX ACK", "--report-calls", path})
	if code != exitFailure || stderr.Len() != 0 {
		t.Fatalf("exit=%d stderr=%q", code, stderr.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "logs.db")); !os.IsNotExist(err) {
		t.Fatalf("artifact used a persistent log database: %v", err)
	}
	data := readReportFixture(t, path)
	if bytes.Contains(data, []byte("artifact-secret")) || bytes.Contains(data, []byte("Authorization")) {
		t.Fatal("artifact exported raw SIP credentials")
	}
	scanner := bufio.NewScanner(bytes.NewReader(data))
	ids := make(map[string]bool)
	failed := 0
	for scanner.Scan() {
		var row callArtifactRecord
		if err := json.Unmarshal(scanner.Bytes(), &row); err != nil {
			t.Fatal(err)
		}
		if row.ScenarioID != "lab" || row.LogRunID != "" || row.FinalCode != 200 || !row.Answered || row.FromUser != "100" || row.ToUser != "600" || ids[row.SIPCallID] {
			t.Fatalf("invalid or duplicate call record: %+v", row)
		}
		ids[row.SIPCallID] = true
		switch row.SIPCallID {
		case "call-501":
			if row.Result != "passed" || row.Messages != 5 || !row.ACKObserved || !row.NormalTermination || !row.RTPMeasured || !row.RTPObserved {
				t.Fatalf("spilled call lost lifecycle or RTP evidence: %+v", row)
			}
		case "call-502":
			if row.Result != "incomplete" || row.Messages != 5 || !row.ACKObserved || !row.NormalTermination || !row.RTPMeasured || row.RTPObserved {
				t.Fatalf("spilled zero-packet measurement should be incomplete: %+v", row)
			}
		case "call-503":
			if row.Result != "incomplete" || row.Messages != 3 || !row.ACKObserved || row.NormalTermination || row.RTPMeasured || row.RTPObserved {
				t.Fatalf("spilled ACK-only call should be incomplete: %+v", row)
			}
		default:
			switch row.Result {
			case "failed":
				failed++
				if row.Messages != 2 || row.ACKObserved || row.NormalTermination || !strings.Contains(row.Reason, "Expected SIP step") {
					t.Fatalf("failed verdict did not explain the missing ACK: %+v", row)
				}
			case "passed":
				if row.Messages != 5 || !row.ACKObserved || !row.NormalTermination || row.RTPMeasured || row.RTPObserved {
					t.Fatalf("incorrect successful call: %+v", row)
				}
			default:
				t.Fatalf("unexpected result: %+v", row)
			}
		}
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if len(ids) != 505 || failed != 12 || !ids["call-505"] {
		t.Fatalf("got %d calls and %d failures; expected all 505 calls and all 12 verdict failures", len(ids), failed)
	}
}

func TestCallArtifactDoesNotFailRunOnIncompleteLifecycle(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "calls.ndjson")
	var out, stderr bytes.Buffer
	command := newCLI(&out, &stderr)
	command.newRunner = func(_ executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			const call = "wire-call"
			for _, event := range []map[string]any{
				callSIPFixture(call, "sent", "INVITE", "invite", "caller", "", 1, 0),
				callSIPFixture(call, "received", "INVITE", "invite", "caller", "callee", 1, 200),
				callSIPFixture(call, "sent", "ACK", "ack", "caller", "callee", 1, 0),
				callSIPFixture(call, "sent", "BYE", "bye", "caller", "callee", 2, 0),
				callSIPFixture(call, "received", "BYE", "bye", "caller", "callee", 2, 200),
			} {
				r.emit(appexecution.EventActionLog, event)
			}
			r.emit(appexecution.EventRTPQuality, callRTPFixture(call, "caller", "callee", "sent", 0))
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	if code := command.execute([]string{"run", "lab", "--db", filepath.Join(dir, "scenarios.db"),
		"--no-log-db", "--report-calls", path}); code != exitSuccess || stderr.Len() != 0 {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
	}
	var row callArtifactRecord
	if err := json.Unmarshal(readReportFixture(t, path), &row); err != nil {
		t.Fatal(err)
	}
	if row.Result != "incomplete" || !row.RTPMeasured || row.RTPObserved || !strings.Contains(row.Reason, "no valid packets") {
		t.Fatalf("zero-packet measurement should only mark the call incomplete: %+v", row)
	}
}
