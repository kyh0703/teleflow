package main

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"

	appexecution "teleflow/internal/app/execution"
	executionports "teleflow/internal/core/execution/ports"
)

func TestHTMLReportDrillsIntoSIPCheckEvidence(t *testing.T) {
	dir := t.TempDir()
	path, jsonPath := filepath.Join(dir, "result.html"), filepath.Join(dir, "result.json")
	var out, stderr bytes.Buffer
	command := newCLI(&out, &stderr)
	command.newRunner = func(_ executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			emit := func(source, direction, kind, method string, code int, callID, phrase string) {
				r.emit(appexecution.EventActionLog, map[string]any{
					"source": source, "timestamp": int64(1735689600000), "instanceLabel": "Lab trunk",
					"sipMessage": map[string]any{
						"direction": direction, "messageType": kind, "method": method, "responseCode": code,
						"callId": callID, "reasonPhrase": phrase, "raw": "Authorization: raw-secret\r\n\r\nprivate-media-body",
					},
				})
			}
			emit("sip", "sent", "request", "INVITE", 0, "first-call", "")
			emit("sip", "received", "response", "INVITE", 180, "first-call", "Ringing")
			emit("sip", "received", "response", "INVITE", 486, "first-call", "Busy <desk>")
			emit("sip", "received", "response", "INVITE", 486, "second-call", "Duplicate sample")
			emit("action", "received", "response", "INVITE", 200, "not-traced", "Synthetic result")
			emit("sip", "sent", "request", "BYE", 0, "bye-only", "")
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	code := command.execute([]string{"run", "lab", "--db", filepath.Join(dir, "scenarios.db"), "--expect-response", "INVITE=200", "--expect-response", "BYE=200", "--report-html=" + path, "--report-json", jsonPath})
	if code != 1 || stderr.Len() != 0 || !strings.Contains(out.String(), "expected INVITE 200; received codes [180 486]") {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
	}
	html := string(readReportFixture(t, path))
	for _, want := range []string{`href="#sip-INVITE"`, `id="sip-INVITE"`, `href="#sip-BYE"`, `id="sip-BYE"`, "180 Ringing", "486 Busy &lt;desk&gt;", "bye-only", "no received BYE responses", "first-call"} {
		if !strings.Contains(html, want) {
			t.Errorf("report is missing %q", want)
		}
	}
	for _, unwanted := range []string{"raw-secret", "private-media-body", "Busy <desk>", "second-call", "not-traced"} {
		if strings.Contains(html, unwanted) {
			t.Errorf("report contains %q", unwanted)
		}
	}
	if data := readReportFixture(t, jsonPath); bytes.Contains(data, []byte("first-call")) {
		t.Fatal("HTML evidence leaked into the JSON report")
	}
}

func TestReportsListSIPProtocolProblemsWithoutRawMessages(t *testing.T) {
	dir := t.TempDir()
	htmlPath, jsonPath, xmlPath := filepath.Join(dir, "r.html"), filepath.Join(dir, "r.json"), filepath.Join(dir, "r.xml")
	var out, stderr bytes.Buffer
	command := newCLI(&out, &stderr)
	command.newRunner = func(_ executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			r.emit(appexecution.EventActionLog, map[string]any{
				"source": "sip", "instanceId": "caller",
				"sipMessage": map[string]any{"direction": "received", "raw": "SIP/2.0 486 Busy Here\r\n" +
					"Via: SIP/2.0/UDP 127.0.0.1;branch=z9hG4bK-1\r\nFrom: <sip:a@x>;tag=1\r\nTo: <sip:b@x>\r\n" +
					"Call-ID: busy-call\r\nCSeq: 1 INVITE\r\nProxy-Authorization: Digest response=\"raw-secret\"\r\nContent-Length: 0\r\n\r\n"},
			})
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	code := command.execute([]string{"run", "lab", "--db", filepath.Join(dir, "scenarios.db"), "--gate", "problems<=0", "--report-html", htmlPath, "--report-json", jsonPath, "--junit", xmlPath})
	const problem = "To: no tag; every response except 100 must have one"
	if code != 1 || !strings.Contains(out.String(), "SIP/SDP checks: 1 problem (1 kind) in 1 message") || !strings.Contains(out.String(), "received 486 (INVITE): "+problem+" x1") {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
	}
	for _, path := range []string{htmlPath, jsonPath, xmlPath} {
		data := string(readReportFixture(t, path))
		if !strings.Contains(data, "no tag; every response except 100 must have one") || !strings.Contains(data, "busy-call") {
			t.Errorf("%s does not list the protocol problem and its Call-ID", filepath.Base(path))
		}
		if strings.Contains(data, "raw-secret") || strings.Contains(data, "Proxy-Authorization") {
			t.Errorf("%s exported the raw SIP message", filepath.Base(path))
		}
	}
}
