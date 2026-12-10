package runlog

import (
	"context"
	"path/filepath"
	"strings"
	app "teleflow/internal/app/runlog"
	"testing"
	"time"
)

func TestWriterFlushesOnBatchAndInjectedTick(t *testing.T) {
	for _, threshold := range []bool{true, false} {
		t.Run(map[bool]string{true: "batch", false: "clock"}[threshold], func(t *testing.T) {
			ticks := make(chan time.Time)
			s, err := open(filepath.Join(t.TempDir(), "logs.db"), ticks)
			if err != nil {
				t.Fatal(err)
			}
			defer s.Close()
			finished := make(chan app.Run, 1)
			s.SetObserver(func(r app.Run) {
				if r.Outcome == "completed" {
					finished <- r
				}
			})
			r := app.Run{ID: "r", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
			s.Start(r)
			count := 1
			if threshold {
				count = 998
			}
			for i := range count {
				s.Append(app.Entry{RunID: "r", Event: app.Event{Sequence: int64(i + 1), Kind: "action", Source: "action", Level: "info", Message: "working"}})
			}
			var n int
			if err := s.db.QueryRow(`SELECT count(*) FROM events`).Scan(&n); err != nil || n != 0 {
				t.Fatalf("premature flush: %d %v", n, err)
			}
			r.Outcome = "completed"
			s.Finish(r, nil)
			if !threshold {
				select {
				case ticks <- time.Now():
				case <-time.After(time.Second):
					t.Fatal("writer did not consume injected clock")
				}
			}
			select {
			case done := <-finished:
				if done.EventCount != int64(count) {
					t.Fatalf("batch lost rows: %+v", done)
				}
			case <-time.After(time.Second):
				t.Fatal("writer did not flush")
			}
		})
	}
}
func TestOverflowRecordsNormalAndProtectedLossSeparately(t *testing.T) {
	s, err := open(filepath.Join(t.TempDir(), "logs.db"), make(chan time.Time))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.capacity = 3
	s.protectedLimit = 5
	r := app.Run{ID: "r", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.Start(r)
	for i, source := range []string{"library", "backend", "action"} {
		s.Append(app.Entry{RunID: "r", Event: app.Event{Sequence: int64(i + 1), Kind: source, Source: source, Level: "info"}})
	}
	for i := int64(4); i <= 9; i++ {
		s.Append(app.Entry{RunID: "r", Event: app.Event{Sequence: i, Kind: "sip", Level: "info", SIPMessage: map[string]any{"direction": "sent"}}})
	}
	r.Outcome = "completed"
	s.Finish(r, nil)
	if err := s.Flush(context.Background()); err != nil {
		t.Fatal(err)
	}
	run, err := s.GetRun(t.Context(), "r")
	if err != nil {
		t.Fatal(err)
	}
	if run.Dropped != 3 || run.DroppedProtected != 2 {
		t.Fatalf("loss not distinguished: %+v", run)
	}
	events, err := s.QueryEvents(t.Context(), "r", app.EventFilter{Levels: []string{"error"}})
	if err != nil || len(events.Events) != 1 || events.Events[0].Kind != "dropped" || !strings.Contains(events.Events[0].Message, "2 SIP/lifecycle entries not stored") {
		t.Fatalf("missing explicit loss: %+v %v", events, err)
	}
}
func TestMigrationRejectsFutureVersion(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`UPDATE schema_version SET version=999`); err != nil {
		t.Fatal(err)
	}
	s.Close()
	if next, err := Open(path); err == nil {
		next.Close()
		t.Fatal("future database was silently opened")
	}
}
