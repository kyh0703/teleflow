package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"slices"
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
	for _, unwanted := range []string{"raw-secret", "private-media-body", "Busy <desk>", "Duplicate sample", "not-traced"} {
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

func TestHTMLReportShowsCallLaddersWithoutLogDB(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "result.html")
	var out, stderr bytes.Buffer
	command := newCLI(&out, &stderr)
	command.newRunner = func(_ executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			emit := func(call, direction, method, branch, toTag string, cseq uint32, code int) {
				data := callSIPFixture(call, direction, method, branch, "caller", toTag, cseq, code)
				msg := data["sipMessage"].(map[string]any)
				raw := strings.Replace(msg["raw"].(string), "artifact-secret", "report-auth-secret", 1)
				msg["raw"] = strings.Replace(raw, "Content-Length: 0\r\n\r\n", "Content-Length: 17\r\n\r\nreport-sdp-secret", 1)
				r.emit(appexecution.EventActionLog, data)
			}
			emit("answered-call", "sent", "INVITE", "invite", "", 1, 0)
			emit("answered-call", "received", "INVITE", "invite", "challenge", 1, 407)
			emit("answered-call", "sent", "INVITE", "retry", "", 2, 0)
			emit("answered-call", "received", "INVITE", "retry", "callee", 2, 200)
			emit("answered-call", "sent", "ACK", "ack", "callee", 2, 0)
			emit("answered-call", "sent", "INVITE", "refresh", "callee", 3, 0)
			emit("answered-call", "received", "INVITE", "refresh", "callee", 3, 488)
			emit("answered-call", "sent", "BYE", "bye", "callee", 4, 0)
			emit("answered-call", "received", "BYE", "bye", "callee", 4, 200)
			emit("pending-call", "sent", "INVITE", "invite", "", 1, 0)
			emit("registration", "sent", "REGISTER", "register", "", 1, 0)
			emit("busy-<call>", "sent", "INVITE", "invite", "", 1, 0)
			for cseq := uint32(2); cseq <= 70; cseq++ {
				emit("busy-<call>", "received", "INFO", "info", "callee", cseq, 200)
			}
			emit("busy-<call>", "received", "INVITE", "invite", "callee", 1, 486)
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	code := command.execute([]string{"run", "lab", "--db", filepath.Join(dir, "scenarios.db"),
		"--no-log-db", "--gate", "asr>=100", "--report-html", path})
	if code != exitFailure || stderr.Len() != 0 {
		t.Fatalf("exit=%d stdout=%q stderr=%q", code, out.String(), stderr.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "logs.db")); !os.IsNotExist(err) {
		t.Fatalf("--no-log-db unexpectedly touched the log database: %v", err)
	}
	html := string(readReportFixture(t, path))
	_, section, found := strings.Cut(html, `<section aria-labelledby="sip-calls"`)
	section, _, _ = strings.Cut(section, "</section>")
	if !found {
		t.Fatal("standalone HTML report has no SIP calls section")
	}
	for _, row := range []struct{ id, status string }{
		{"answered-call", "passed"}, {"pending-call", "incomplete"}, {"busy-&lt;call&gt;", "failed"},
	} {
		if !slices.ContainsFunc(strings.Split(section, "<tbody"), func(group string) bool {
			return strings.Contains(group, row.id) && strings.Contains(group, `data-call-status="`+row.status+`"`)
		}) {
			t.Errorf("missing %s row for %s", row.status, row.id)
		}
	}
	_, answered, _ := strings.Cut(section, `data-call-key="answered-call 100 600"`)
	answered, _, _ = strings.Cut(answered, "</tbody>")
	for _, want := range []string{"Answered (200)", "2xx ACK: observed", "RTP: not observed", "BYE/2xx: observed"} {
		if !strings.Contains(answered, want) {
			t.Errorf("answered-call lifecycle missing %q", want)
		}
	}
	for _, want := range []string{`<details open>`, "486 INVITE", "7 messages omitted", "Lab trunk"} {
		if !strings.Contains(section, want) {
			t.Errorf("failed-call ladder missing %q", want)
		}
	}
	for _, unwanted := range []string{"report-auth-secret", "report-sdp-secret", "Authorization:", "<call>"} {
		if strings.Contains(html, unwanted) {
			t.Errorf("report leaked %q", unwanted)
		}
	}
	if strings.Contains(section, "registration") {
		t.Fatal("REGISTER incorrectly listed as an INVITE call")
	}
}

func TestHTMLReportPrioritizesFailuresBeyondItsCallLimit(t *testing.T) {
	dir := t.TempDir()
	for _, key := range []string{"TMPDIR", "TMP", "TEMP"} {
		t.Setenv(key, dir)
	}
	path := filepath.Join(dir, "result.html")
	var out, stderr bytes.Buffer
	command := newCLI(&out, &stderr)
	command.newRunner = func(_ executionports.ScenarioRepository) scenarioRunner {
		return &fakeRunner{start: func(r *fakeRunner, id string) error {
			emit := func(call, direction, method, branch, toTag string, cseq uint32, code int) {
				r.emit(appexecution.EventActionLog, callSIPFixture(call, direction, method, branch, "caller", toTag, cseq, code))
			}
			for i := 1; i <= 500; i++ {
				call := fmt.Sprintf("passed-%03d", i)
				emit(call, "sent", "INVITE", "invite", "", 1, 0)
				emit(call, "received", "INVITE", "invite", "callee", 1, 200)
				emit(call, "sent", "ACK", "ack", "callee", 1, 0)
				emit(call, "sent", "BYE", "bye", "callee", 2, 0)
				emit(call, "received", "BYE", "bye", "callee", 2, 200)
			}
			emit("late-busy", "sent", "INVITE", "invite", "", 1, 0)
			emit("late-busy", "received", "INVITE", "invite", "callee", 1, 486)
			emit("late-busy", "sent", "ACK", "invite", "callee", 1, 0)
			emit("late-missing-ack", "sent", "INVITE", "invite", "", 1, 0)
			emit("late-missing-ack", "received", "INVITE", "invite", "callee", 1, 200)
			emit("late-missing-bye", "sent", "INVITE", "invite", "", 1, 0)
			emit("late-missing-bye", "received", "INVITE", "invite", "callee", 1, 200)
			emit("late-missing-bye", "sent", "ACK", "ack", "callee", 1, 0)
			r.emit(appexecution.EventRTPQuality, callRTPFixture("late-missing-bye", "caller", "callee", "sent", 19))
			r.emit(appexecution.EventCompleted, map[string]any{"scenarioId": id})
			return nil
		}}
	}
	code := command.execute([]string{"run", "lab", "--db", filepath.Join(dir, "scenarios.db"),
		"--no-log-db", "--expect-call", "TX INVITE -> RX INVITE=200 -> TX ACK", "--report-html", path})
	if code != exitFailure || stderr.Len() != 0 {
		t.Fatalf("exit=%d stderr=%q", code, stderr.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "logs.db")); !os.IsNotExist(err) {
		t.Fatalf("--no-log-db unexpectedly touched the log database: %v", err)
	}
	if files, err := filepath.Glob(filepath.Join(dir, "teleflow-ci-calls-*")); err != nil || len(files) != 0 {
		t.Fatalf("temporary SIP metadata remained after writing the report: %v, %v", files, err)
	}
	page := string(readReportFixture(t, path))
	_, section, _ := strings.Cut(page, `<section aria-labelledby="sip-calls"`)
	section, _, _ = strings.Cut(section, "</section>")
	firstFailure := `<tbody data-call-status="failed" data-call-key="late-busy 100 600">`
	secondFailure := `<tbody data-call-status="failed" data-call-key="late-missing-ack 100 600">`
	_, first, found := strings.Cut(section, firstFailure)
	first, _, _ = strings.Cut(first, "</tbody>")
	if !found || !strings.Contains(first, `<details open>`) || !strings.Contains(first, "486 INVITE") || !strings.Contains(first, "<code>ACK</code>") {
		t.Fatal("first failure, at call 501, is missing its open SIP ladder and ACK")
	}
	if !strings.Contains(section, secondFailure) || strings.Index(section, secondFailure) > strings.Index(section, `data-call-key="passed-001`) {
		t.Fatal("late verdict failure was not prioritized over passing calls")
	}
	incomplete := `<tbody data-call-status="incomplete" data-call-key="late-missing-bye 100 600">`
	_, third, found := strings.Cut(section, incomplete)
	third, _, _ = strings.Cut(third, "</tbody>")
	if !found || !strings.Contains(third, "2xx ACK: observed") || !strings.Contains(third, "RTP: valid packets observed") ||
		!strings.Contains(third, "BYE/2xx: not observed") || strings.Index(section, incomplete) > strings.Index(section, `data-call-key="passed-001`) {
		t.Fatal("spilled incomplete call was not prioritized with its retained lifecycle evidence")
	}
	if count := strings.Count(section, "<tbody "); count != 500 || strings.Contains(section, "passed-498") {
		t.Fatalf("late failures and incomplete calls should displace passed calls within the 500-call cap: %d rows", count)
	}
	if strings.Contains(page, "artifact-secret") {
		t.Fatal("raw SIP leaked to HTML")
	}
}
