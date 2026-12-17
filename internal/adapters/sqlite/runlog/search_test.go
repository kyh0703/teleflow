package runlog

import (
	"slices"
	"testing"
	"time"

	app "teleflow/internal/app/runlog"
)

func TestSearchCallsStoredEndpoints(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	scenarioRun(t, s, app.Run{ID: "other", StartedAt: base}, invite("shared", "100", "200", 200, "OK"))
	run := app.Run{ID: "trace", StartedAt: base + 1000, Kind: "test", Outcome: "running"}
	s.Start(run)
	s.Append(app.Entry{RunID: run.ID, SIPCallID: "shared", Raw: "Authorization: Bearer 192.0.2.77:7000", Event: app.Event{
		Sequence: 1, Timestamp: run.StartedAt, Kind: "sip", Source: "sip", Message: "192.0.2.78:7000",
		SIPMessage: map[string]any{
			"direction": "received", "method": "INVITE", "callId": "shared", "from": "100", "to": "200",
			"sourceAddr": "192.0.2.10:5060", "destinationAddr": "[2001:db8::2]:5061",
			"contactAddr": "192.0.2.11:5080", "viaAddr": "192.0.2.12:5090",
			"viaReceived": "2001:db8::3", "viaRport": "45000", "sdpAudioAddr": "192.0.2.13:16000",
			"note": "192.0.2.79:7000", "routingHeaders": map[string]string{"authorization": "192.0.2.80:7000"},
		},
	}})
	appendWire(s, run.ID, 2, run.StartedAt+1, wire{callID: "shared", method: "INVITE", direction: "sent", code: 200})
	s.Append(app.Entry{RunID: run.ID, SIPCallID: "shared", Event: app.Event{Sequence: 3, Kind: "rtp-diagnostics", Timestamp: run.StartedAt + 2},
		Data: map[string]any{"rtpDiagnostics": app.RTPDiagnostics{SIPCallID: "shared", Sent: 41000, Media: map[string]any{
			"localAddr": "192.0.2.14:16002", "sdpRemote": "192.0.2.15:16004", "rxAddr": "192.0.2.16:16006", "txAddr": "192.0.2.17:16008",
			"secret": "192.0.2.81:7000",
		}}},
	})
	appendWire(s, run.ID, 4, run.StartedAt+3, wire{callID: "unrelated", method: "INVITE", direction: "received"})
	run.Outcome, run.FinishedAt = "completed", run.StartedAt+10
	s.Finish(run, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{"192.0.2.10", "[2001:DB8::2]:5061", "192.0.2.11:5080", "192.0.2.12", "2001:db8::3", "[2001:db8::3]:45000", "45000", "192.0.2.13", "192.0.2.14", "192.0.2.15:16004", "192.0.2.16", ":16008", "192.0.2."} {
		t.Run(query, func(t *testing.T) {
			page, err := s.SearchCalls(t.Context(), app.CallSearch{Query: query, Result: "passed"})
			if err != nil || !slices.Equal(hitKeys(page), []string{"trace/shared"}) {
				t.Fatalf("search %q: hits %v, err %v", query, hitKeys(page), err)
			}
			if query == "[2001:db8::3]:45000" && page.Hits[0].MatchedEndpoint != query {
				t.Errorf("Via mapping = %q, want %q", page.Hits[0].MatchedEndpoint, query)
			}
		})
	}
	for _, query := range []string{"7000", "41000", "192.0.2.7", "192.0.2.8", "192.0.%", "192.0._", "1600"} {
		page, err := s.SearchCalls(t.Context(), app.CallSearch{Query: query})
		if err != nil || len(page.Hits) != 0 {
			t.Errorf("unexpected match for %q: %v, err %v", query, hitKeys(page), err)
		}
	}
}

func TestSearchCallsRegistrationEvidenceAndCursor(t *testing.T) {
	s := openTemp(t)
	base := time.Now().UnixMilli()
	run := app.Run{ID: "b", ScenarioID: "phones", StartedAt: base, Kind: "test", Outcome: "running"}
	s.Start(run)
	for i, code := range []int{0, 401, 0, 200} {
		msg := map[string]any{"method": "REGISTER", "callId": "binding", "from": "2121", "to": "2121", "direction": "sent", "sourceAddr": "203.0.113.5:5060"}
		if code != 0 {
			msg["responseCode"], msg["direction"] = code, "received"
		}
		if code == 200 {
			msg["registrationContacts"] = []map[string]any{{"uri": "sip:2121@one.invalid"}, {"uri": "sips:2121:private@203.0.113.9:5081;transport=tls?Authorization=203.0.113.89:5065"}}
			msg["natRegister"] = map[string]string{"LocalSocket": "10.0.0.4:5170", "Mapped": "203.0.113.10:6070"}
		}
		s.Append(app.Entry{RunID: run.ID, SIPCallID: "binding", Event: app.Event{Sequence: int64(i + 1), Kind: "sip", Timestamp: base + int64(i), Source: "sip", SIPMessage: msg}})
	}
	appendWire(s, run.ID, 5, base, wire{callID: "conversation", from: "2121", to: "1234", method: "INVITE", direction: "received", code: 200})
	appendWire(s, run.ID, 6, base+6, wire{callID: "rejected", from: "2121", method: "REGISTER", direction: "sent", code: 403})
	appendWire(s, run.ID, 7, base+7, wire{callID: "waiting", from: "2121", method: "REGISTER", direction: "sent"})
	run.Outcome, run.FinishedAt = "completed", base+10
	s.Finish(run, nil)
	scenarioRun(t, s, app.Run{ID: "a", ScenarioID: "others", StartedAt: base}, invite("binding", "2121", "1234", 200, "OK"))
	s.Start(app.Run{ID: "live", StartedAt: base + 100, Outcome: "running"})
	appendWire(s, "live", 1, base+100, wire{callID: "live-binding", from: "2121", method: "REGISTER", direction: "sent"})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	search := app.CallSearch{Query: "2121", Result: "passed", Limit: 1}
	for i, want := range []string{"b/binding", "b/conversation", "a/binding"} {
		page, err := s.SearchCalls(t.Context(), search)
		if err != nil || !slices.Equal(hitKeys(page), []string{want}) || (page.Next != "") != (i < 2) {
			t.Fatalf("page %d: %v, cursor %q, err %v", i, hitKeys(page), page.Next, err)
		}
		if i == 0 && (page.Hits[0].Method != "REGISTER" || page.Hits[0].Call.FinalCode != 200 || page.Hits[0].Call.Messages != 4) {
			t.Errorf("incorrect REGISTER summary: %+v", page.Hits[0])
		}
		search.Before = page.Next
	}
	for _, tc := range []struct {
		query, result string
		want          []string
	}{
		{"binding", "", []string{"b/binding"}},
		{"203.0.113.5:5060", "", []string{"b/binding"}},
		{"203.0.113.9:5081", "", []string{"b/binding"}},
		{"10.0.0.4:5170", "", []string{"b/binding"}},
		{"203.0.113.10", "", []string{"b/binding"}},
		{"2121", "failed", []string{"b/rejected"}},
		{"2121", "incomplete", []string{"b/waiting"}},
		{"private", "", nil},
		{"203.0.113.89:5065", "", nil},
	} {
		page, err := s.SearchCalls(t.Context(), app.CallSearch{Query: tc.query, ScenarioID: "phones", Result: tc.result})
		if err != nil || !slices.Equal(hitKeys(page), tc.want) {
			t.Errorf("search %q (%s): %v, err %v", tc.query, tc.result, hitKeys(page), err)
		} else if tc.query == "203.0.113.9:5081" && page.Hits[0].MatchedEndpoint != tc.query {
			t.Errorf("expected only the host and port from Contact: %q", page.Hits[0].MatchedEndpoint)
		}
	}
	if calls := callsByID(t, s, run.ID, app.CallFilter{}); len(calls) != 1 || calls["conversation"].FinalCode != 200 {
		t.Fatalf("REGISTER should not count as a call: %+v", calls)
	}
}
