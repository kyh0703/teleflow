package runlog

import (
	"path/filepath"
	"strings"
	app "teleflow/internal/app/runlog"
	"testing"
	"time"
)

func TestEventFiltersAreLiteralAndRunScoped(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, id := range []string{"one", "two"} {
		s.Start(app.Run{ID: id, Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"})
	}
	for i, e := range []app.Event{{Kind: "backend", Source: "backend", Level: "info", InstanceID: "a", Message: "100%_READY"}, {Kind: "library", Source: "library", Level: "debug", InstanceID: "a", Message: "100%_READY"}, {Kind: "backend", Source: "backend", Level: "error", InstanceID: "b", Message: "100%_READY"}, {Kind: "backend", Source: "backend", Level: "info", InstanceID: "a", Message: "100xxREADY"}} {
		e.Sequence = int64(i + 1)
		s.Append(app.Entry{RunID: "one", Event: e})
		s.Append(app.Entry{RunID: "two", Event: e})
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := s.QueryEvents(t.Context(), "one", app.EventFilter{Sources: []string{"backend"}, Levels: []string{"info"}, InstanceIDs: []string{"a"}, Text: "%_ready"})
	if err != nil || len(p.Events) != 1 || p.Events[0].Sequence != 1 {
		t.Fatalf("filters lost isolation or treated text as LIKE pattern: %+v %v", p, err)
	}
	p, err = s.QueryEvents(t.Context(), "one", app.EventFilter{Levels: []string{"debug"}})
	if err != nil || len(p.Events) != 1 || p.Events[0].Level != "debug" {
		t.Fatalf("debug unavailable: %+v %v", p, err)
	}
}
func TestInspectorFiltersBeforePaging(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for i, id := range []string{"first", "second"} {
		s.Start(app.Run{ID: id, Kind: "test", StartedAt: int64(1000 + i), Outcome: "running"})
	}
	for i, kind := range []string{"action", "sip", "backend", "sip"} {
		event := app.Event{Sequence: int64(i + 1), Kind: kind, Source: "action", Level: "info", Message: "call"}
		if kind == "sip" {
			event.SIPMessage = map[string]any{"direction": "received", "method": "INVITE", "callId": "wire-id"}
		}
		s.Append(app.Entry{RunID: "first", SIPCallID: "wire-id", Event: event})
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := s.SetPinned(t.Context(), "first", true); err != nil {
		t.Fatal(err)
	}
	runs, err := s.ListRuns(t.Context(), app.RunFilter{PinnedOnly: true, Limit: 1})
	if err != nil || len(runs.Runs) != 1 || runs.Runs[0].ID != "first" || runs.Next != 0 {
		t.Fatalf("expected just the pinned run, got %+v: %v", runs, err)
	}
	filter := app.EventFilter{SIPOnly: true, SIPCallID: "wire-id", Limit: 1}
	for _, want := range []int64{2, 4} {
		page, err := s.QueryEvents(t.Context(), "first", filter)
		if err != nil || len(page.Events) != 1 || page.Events[0].Sequence != want || page.Events[0].SIPMessage == nil {
			t.Fatalf("expected SIP event %d, got %+v: %v", want, page, err)
		}
		filter.After = page.Next
	}
}

func TestInspectorSeparatesWireMessagesFromActions(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	r := app.Run{ID: "call", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.Start(r)
	for i, source := range []string{"sip", "sip", "action"} {
		entry, _ := app.FromPayload(r.ID, "scenario:action-log", map[string]any{
			"sequence": i + 1, "source": source, "message": "INVITE",
			"sipMessage": map[string]any{"direction": "received", "method": "INVITE", "callId": "leg-1"},
		})
		s.Append(entry)
	}
	r.Outcome = "completed"
	s.Finish(r, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	events, err := s.QueryEvents(t.Context(), r.ID, app.EventFilter{SIPCallID: "leg-1"})
	if err != nil || len(events.Events) != 3 || events.Events[2].Kind != "action" || events.Events[2].SIPMessage["callId"] != "leg-1" {
		t.Fatalf("lost the action and its call link: %+v %v", events, err)
	}
	calls, err := s.ListCalls(t.Context(), r.ID, app.CallFilter{})
	if err != nil || len(calls.Calls) != 1 || calls.Calls[0].Messages != 2 {
		t.Fatalf("incorrect packet count: %+v %v", calls, err)
	}
	if _, err := s.db.Exec(`UPDATE events SET kind='sip' WHERE run_id=? AND source='action'`, r.ID); err != nil {
		t.Fatal(err)
	}
	wire, err := s.QueryEvents(t.Context(), r.ID, app.EventFilter{SIPOnly: true})
	if err != nil || len(wire.Events) != 2 || wire.Events[1].Sequence != 2 {
		t.Fatalf("legacy action was counted or retransmission was lost: %+v %v", wire, err)
	}
}

func TestQueryEventsSplitsRegisterFromCallSignaling(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	r := app.Run{ID: "split", Kind: "test", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.Start(r)
	events := []struct {
		method string
		code   int
	}{
		{"REGISTER", 0},
		{"REGISTER", 401},
		{"INVITE", 0},
		{"INVITE", 180},
		{"UPDATE", 0},
	}
	for i, item := range events {
		s.Append(app.Entry{RunID: r.ID, SIPCallID: "id", Raw: "wire", Event: app.Event{
			Sequence: int64(i + 1), Timestamp: int64(i + 1), Kind: "sip", Source: "sip", Level: "info", Message: item.method,
			SIPMessage: map[string]any{"direction": "received", "method": item.method, "code": item.code, "callId": "id"},
		}})
	}
	s.Append(app.Entry{RunID: r.ID, Event: app.Event{Sequence: 6, Kind: "audio-codec", Source: "action", Level: "info", Message: "codec"}})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	register, err := s.QueryEvents(t.Context(), r.ID, app.EventFilter{SIPOnly: true, SIPMethods: []string{"REGISTER"}})
	if err != nil || len(register.Events) != 2 || register.Events[0].Sequence != 1 || register.Events[1].Sequence != 2 {
		t.Fatalf("register filter: %+v %v", register, err)
	}
	call, err := s.QueryEvents(t.Context(), r.ID, app.EventFilter{SIPOnly: true, IncludeAudio: true, ExcludeSIPMethods: []string{"REGISTER"}})
	if err != nil || len(call.Events) != 4 || call.Events[0].Sequence != 3 || call.Events[3].Sequence != 6 {
		t.Fatalf("call filter with audio: %+v %v", call, err)
	}
	callOnly, err := s.QueryEvents(t.Context(), r.ID, app.EventFilter{SIPOnly: true, ExcludeSIPMethods: []string{"REGISTER"}})
	if err != nil || len(callOnly.Events) != 3 || callOnly.Events[0].Sequence != 3 {
		t.Fatalf("call filter: %+v %v", callOnly, err)
	}
}

func TestInspectorLoadsSelectedCodecWithoutAddingSIPPackets(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.Start(app.Run{ID: "audio", Kind: "run", Outcome: "running", StartedAt: time.Now().UnixMilli()})
	for i, id := range []string{"leg-a", "leg-b"} {
		entry, ok := app.FromPayload("audio", "scenario:action-log", map[string]any{
			"sequence": i + 1, "instanceId": "phone", "source": "action", "callId": "primary",
			"negotiatedAudio": map[string]any{"callId": id, "codec": "PCMA", "clockRate": 8000, "txPayload": 8, "rxPayload": 8},
		})
		if !ok {
			t.Fatal("missing codec event")
		}
		s.Append(entry)
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	wire, err := s.QueryEvents(t.Context(), "audio", app.EventFilter{SIPOnly: true})
	if err != nil || len(wire.Events) != 0 {
		t.Fatalf("codec selection is not a wire packet: %+v %v", wire, err)
	}
	page, err := s.QueryEvents(t.Context(), "audio", app.EventFilter{SIPOnly: true, IncludeAudio: true, SIPCallID: "leg-b"})
	if err != nil || len(page.Events) != 1 || page.Events[0].SIPMessage != nil || page.Events[0].CallID != "primary" {
		t.Fatalf("expected one selection on the requested leg: %+v %v", page, err)
	}
	selection := page.Events[0].NegotiatedAudio
	if selection == nil || selection.CallID != "leg-b" || selection.Codec != "PCMA" || selection.ClockRate != 8000 || selection.TxPayload != 8 || selection.RxPayload != 8 {
		t.Fatalf("incorrect stored media: %+v", selection)
	}
}

func TestInspectorReadsAssertionAfterSuccessfulCall(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	r := app.Run{ID: "unexpected-answer", Kind: "test", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.Start(r)
	r.Outcome = "failed"
	s.Finish(r, map[string]any{
		"passed": false, "execution": "completed",
		"callChecks": []any{map[string]any{
			"passed": false, "failures": []any{map[string]string{"callId": "leg-1", "step": "RX INVITE=486", "observed": "RX INVITE=200"}},
		}},
	})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	detail, err := s.GetRunDetail(t.Context(), r.ID)
	if err != nil || detail.Failure == nil || detail.Failure.Execution != "completed" || len(detail.Failure.CallChecks) != 1 {
		t.Fatalf("missing test failure for a completed call: %+v, %v", detail, err)
	}
	failures := detail.Failure.CallChecks[0].Failures
	if len(failures) != 1 || failures[0].Step != "RX INVITE=486" || failures[0].Observed != "RX INVITE=200" || failures[0].CallID != "leg-1" {
		t.Fatalf("lost the failing SIP exchange: %+v", failures)
	}
}

func TestSizeRetentionDeletesOldestAndKeepsPinned(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Now()
	for i, id := range []string{"pinned", "oldest", "newest"} {
		r := app.Run{ID: id, Kind: "run", StartedAt: now.Add(time.Duration(i) * time.Second).UnixMilli(), Outcome: "running", Pinned: id == "pinned"}
		s.Start(r)
		for j := range 100 {
			s.Append(app.Entry{RunID: id, Event: app.Event{Sequence: int64(j + 1), Kind: "action", Level: "info", Message: strings.Repeat(id, 1000)}})
		}
		r.Outcome = "completed"
		s.Finish(r, nil)
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	var pages, free, size int64
	s.db.QueryRow(`PRAGMA page_count`).Scan(&pages)
	s.db.QueryRow(`PRAGMA freelist_count`).Scan(&free)
	s.db.QueryRow(`PRAGMA page_size`).Scan(&size)
	if err := s.Retain(t.Context(), now, 30*24*time.Hour, (pages-free-20)*size); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetRun(t.Context(), "oldest"); err == nil {
		t.Fatal("oldest unpinned run survived size retention")
	}
	for _, id := range []string{"pinned", "newest"} {
		if _, err := s.GetRun(t.Context(), id); err != nil {
			t.Fatalf("retention deleted %s: %v", id, err)
		}
	}
}
func TestPinAndDeleteCascadeSurviveReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	r := app.Run{ID: "r", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.Start(r)
	s.Append(app.Entry{RunID: "r", Raw: "INVITE sip:b SIP/2.0\r\n\r\n", Event: app.Event{Sequence: 1, Kind: "sip", SIPMessage: map[string]any{"direction": "sent"}}})
	r.Outcome = "completed"
	s.Finish(r, nil)
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := s.SetPinned(t.Context(), "r", true); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	r, err = s.GetRun(t.Context(), "r")
	if err != nil || !r.Pinned {
		t.Fatalf("pin lost: %+v %v", r, err)
	}
	if err := s.Delete(t.Context(), "r"); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"events", "sip_messages", "raw_messages"} {
		var count int
		if err := s.db.QueryRow(`SELECT count(*) FROM ` + table).Scan(&count); err != nil || count != 0 {
			t.Fatalf("orphaned %s: %d %v", table, count, err)
		}
	}
}
