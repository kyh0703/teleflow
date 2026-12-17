package runlog

import (
	"archive/zip"
	"bytes"
	"encoding/csv"
	"io"
	"path/filepath"
	"testing"
	"time"

	"teleflow/internal/app/execution/sipcheck"
	"teleflow/internal/app/execution/testhistory"
	app "teleflow/internal/app/runlog"
)

type wire struct {
	callID, direction, method string
	code                      int
	reason, from, to          string
	cseq                      uint32
	instanceID, label         string
}

func appendWire(s *Store, runID string, seq, ts int64, w wire) {
	sip := map[string]any{"direction": w.direction, "method": w.method, "callId": w.callID, "from": w.from, "to": w.to}
	if w.code > 0 {
		sip["responseCode"] = w.code
		sip["reasonPhrase"] = w.reason
	}
	if w.cseq > 0 {
		sip["cseq"] = w.cseq
	}
	instanceID, label := "inst-"+w.from, "Phone "+w.from
	if w.instanceID != "" {
		instanceID, label = w.instanceID, w.label
	}
	s.Append(app.Entry{RunID: runID, SIPCallID: w.callID, Raw: w.method + " raw", Event: app.Event{Sequence: seq, Timestamp: ts, Kind: "sip", Level: "info", Source: "action", InstanceID: instanceID, InstanceLabel: label, Message: w.method, SIPMessage: sip}})
}

func finishedCallRun(t *testing.T, s *Store, runID string, base int64, wires []wire, verdict *testhistory.Verdict) {
	t.Helper()
	run := app.Run{ID: runID, Kind: "test", StartedAt: base, Outcome: "running"}
	s.Start(run)
	for i, w := range wires {
		appendWire(s, runID, int64(i+1), base+int64(i)*10, w)
	}
	run.Outcome = "completed"
	run.FinishedAt = base + 1000
	if verdict != nil {
		s.Finish(run, *verdict)
	} else {
		s.Finish(run, nil)
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func openTemp(t *testing.T) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func callsByID(t *testing.T, s *Store, runID string, f app.CallFilter) map[string]app.Call {
	t.Helper()
	p, err := s.ListCalls(t.Context(), runID, f)
	if err != nil {
		t.Fatal(err)
	}
	calls := map[string]app.Call{}
	for _, c := range p.Calls {
		calls[c.SIPCallID] = c
	}
	return calls
}

func TestCallSummaryResultsReasonsAndProblems(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	wires := []wire{
		{callID: "auth", direction: "sent", method: "INVITE", from: "100", to: "200"},
		{callID: "auth", direction: "received", method: "INVITE", code: 407, reason: "Proxy Authentication Required", from: "100", to: "200"},
		{callID: "auth", direction: "sent", method: "ACK", from: "100", to: "200"},
		{callID: "auth", direction: "sent", method: "INVITE", from: "100", to: "200"},
		{callID: "auth", direction: "received", method: "INVITE", code: 180, reason: "Ringing", from: "100", to: "200"},
		{callID: "auth", direction: "received", method: "INVITE", code: 200, reason: "OK", from: "100", to: "200"},
		{callID: "busy", direction: "sent", method: "INVITE", from: "101", to: "201"},
		{callID: "busy", direction: "received", method: "INVITE", code: 486, reason: "Busy Here", from: "101", to: "201"},
		{callID: "ringing", direction: "sent", method: "INVITE", from: "102", to: "202"},
		{callID: "ringing", direction: "received", method: "INVITE", code: 180, reason: "Ringing", from: "102", to: "202"},
		{callID: "slow", direction: "sent", method: "INVITE", from: "103", to: "203"},
		{callID: "slow", direction: "received", method: "INVITE", code: 200, reason: "OK", from: "103", to: "203"},
		{callID: "register", direction: "sent", method: "REGISTER", from: "104", to: "104"},
		{callID: "register", direction: "received", method: "REGISTER", code: 200, reason: "OK", from: "104", to: "104"},
	}
	verdict := testhistory.Verdict{
		Passed: false, Execution: "completed",
		CallChecks: []sipcheck.CallCheck{{Rule: "CALL", Failures: []sipcheck.CallFailure{
			{CallID: "slow", Step: "RX INVITE=200", Reason: "took 2000ms"},
			{CallID: "slow", Step: "RX BYE", Reason: "missing"},
		}}},
		ProtocolChecks: []testhistory.ProtocolProblem{
			{CallID: "auth", Count: 2, Problem: "missing Contact"},
			{CallID: "auth", Count: 1, Problem: "bad SDP"},
			{CallID: "busy", Count: 4, Problem: "missing Contact"},
		},
	}
	finishedCallRun(t, s, "r", base, wires, &verdict)

	calls := callsByID(t, s, "r", app.CallFilter{})
	want := map[string]app.Call{
		"auth":    {SIPCallID: "auth", InstanceID: "inst-100", InstanceLabel: "Phone 100", FromUser: "100", ToUser: "200", FirstAt: base, LastAt: base + 50, FinalCode: 200, Result: "passed", Messages: 6, Problems: 3},
		"busy":    {SIPCallID: "busy", InstanceID: "inst-101", InstanceLabel: "Phone 101", FromUser: "101", ToUser: "201", FirstAt: base + 60, LastAt: base + 70, FinalCode: 486, Result: "failed", Reason: "SIP 486 Busy Here", Messages: 2, Problems: 4},
		"ringing": {SIPCallID: "ringing", InstanceID: "inst-102", InstanceLabel: "Phone 102", FromUser: "102", ToUser: "202", FirstAt: base + 80, LastAt: base + 90, Result: "incomplete", Messages: 2},
		"slow":    {SIPCallID: "slow", InstanceID: "inst-103", InstanceLabel: "Phone 103", FromUser: "103", ToUser: "203", FirstAt: base + 100, LastAt: base + 110, FinalCode: 200, Result: "failed", Reason: "RX INVITE=200: took 2000ms", Messages: 2},
	}
	if len(calls) != len(want) {
		t.Fatalf("calls: %+v", calls)
	}
	for id, w := range want {
		if calls[id] != w {
			t.Errorf("%s:\n got %+v\nwant %+v", id, calls[id], w)
		}
	}

	failed := callsByID(t, s, "r", app.CallFilter{Result: "failed"})
	if len(failed) != 2 || failed["busy"].SIPCallID == "" || failed["slow"].SIPCallID == "" {
		t.Fatalf("failed filter: %+v", failed)
	}
	byNumber := callsByID(t, s, "r", app.CallFilter{Query: "20"})
	if len(byNumber) != 4 {
		t.Fatalf("query by number: %+v", byNumber)
	}
	byCallID := callsByID(t, s, "r", app.CallFilter{Query: "RING"})
	if len(byCallID) != 1 || byCallID["ringing"].SIPCallID == "" {
		t.Fatalf("case-insensitive call id query: %+v", byCallID)
	}
	if _, err := s.ListCalls(t.Context(), "r", app.CallFilter{Result: "unknown"}); err == nil {
		t.Fatal("unknown result filter accepted")
	}
}

func TestCallPagesFollowFirstAtThenCallID(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	run := app.Run{ID: "r", Kind: "run", StartedAt: base, Outcome: "running"}
	s.Start(run)
	for i, id := range []string{"c", "b", "a"} {
		appendWire(s, "r", int64(i+1), base, wire{callID: id, direction: "sent", method: "INVITE", from: "1", to: "2"})
	}
	run.Outcome = "completed"
	s.Finish(run, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := s.ListCalls(t.Context(), "r", app.CallFilter{Limit: 2})
	if err != nil || len(p.Calls) != 2 || p.Calls[0].SIPCallID != "a" || p.Calls[1].SIPCallID != "b" || p.Next == "" {
		t.Fatalf("first page: %+v %v", p, err)
	}
	p, err = s.ListCalls(t.Context(), "r", app.CallFilter{Limit: 2, After: p.Next})
	if err != nil || len(p.Calls) != 1 || p.Calls[0].SIPCallID != "c" || p.Next != "" {
		t.Fatalf("last page: %+v %v", p, err)
	}
	if _, err := s.ListCalls(t.Context(), "r", app.CallFilter{After: "not a cursor"}); err == nil {
		t.Fatal("invalid cursor accepted")
	}
}

func TestCallsArePendingWhileRunIsRunning(t *testing.T) {
	s := openTemp(t)
	s.Start(app.Run{ID: "r", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"})
	appendWire(s, "r", 1, time.Now().UnixMilli(), wire{callID: "c", direction: "sent", method: "INVITE"})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := s.ListCalls(t.Context(), "r", app.CallFilter{})
	if err != nil || !p.Pending || len(p.Calls) != 0 || p.Calls == nil {
		t.Fatalf("running run: %+v %v", p, err)
	}
	if _, err := s.ListCalls(t.Context(), "missing", app.CallFilter{}); err == nil {
		t.Fatal("missing run listed")
	}
}

func TestExportWritesQuotedCallsCSV(t *testing.T) {
	s := openTemp(t)
	reason := `took "long", 2000ms`
	verdict := testhistory.Verdict{CallChecks: []sipcheck.CallCheck{{Failures: []sipcheck.CallFailure{{CallID: "a,b", Step: "RX INVITE", Reason: reason}}}}}
	finishedCallRun(t, s, "r", time.Now().UnixMilli(), []wire{{callID: "a,b", direction: "sent", method: "INVITE", from: "1", to: "2"}}, &verdict)
	var out bytes.Buffer
	if err := s.Export(t.Context(), "r", &out); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil {
		t.Fatal(err)
	}
	var rows [][]string
	for _, f := range zr.File {
		if f.Name != "calls.csv" {
			continue
		}
		r, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(r)
		r.Close()
		if rows, err = csv.NewReader(bytes.NewReader(body)).ReadAll(); err != nil {
			t.Fatalf("calls.csv is not valid CSV: %v\n%s", err, body)
		}
	}
	header := []string{"sipCallId", "instanceId", "instanceLabel", "fromUser", "toUser", "firstAt", "lastAt", "finalCode", "result", "reason", "messages", "problems"}
	if len(rows) != 2 || len(rows[0]) != len(header) {
		t.Fatalf("rows: %q", rows)
	}
	for i, name := range header {
		if rows[0][i] != name {
			t.Fatalf("header: %q", rows[0])
		}
	}
	if rows[1][0] != "a,b" || rows[1][8] != "failed" || rows[1][9] != "RX INVITE: "+reason {
		t.Fatalf("row: %q", rows[1])
	}
}
