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
