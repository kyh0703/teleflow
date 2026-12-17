package runlog

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	app "teleflow/internal/app/runlog"
	"testing"
	"time"
)

func TestRunCursorIncludesTimestampTies(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Now().UnixMilli()
	for i, ts := range []int64{now, now, now, now - 1} {
		r := app.Run{ID: fmt.Sprint(i), Kind: "run", StartedAt: ts, Outcome: "completed"}
		s.Start(r)
		s.Finish(r, nil)
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := s.ListRuns(t.Context(), app.RunFilter{Limit: 2})
	if err != nil || len(p.Runs) != 3 || p.Next != now {
		t.Fatalf("tie page: %+v %v", p, err)
	}
	p, err = s.ListRuns(t.Context(), app.RunFilter{Limit: 2, Before: p.Next})
	if err != nil || len(p.Runs) != 1 || p.Runs[0].ID != "3" {
		t.Fatalf("lost run: %+v %v", p, err)
	}
}
func TestRawStorageCompressesRepeatedWireBody(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	s.Start(app.Run{ID: "r", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"})
	raw := "INVITE sip:b SIP/2.0\r\n\r\n" + strings.Repeat("a=rtpmap:0 PCMU/8000\r\n", 200)
	s.Append(app.Entry{RunID: "r", Raw: raw, Event: app.Event{Sequence: 1, Kind: "sip", SIPMessage: map[string]any{"direction": "sent"}}})
	if err := s.Flush(context.Background()); err != nil {
		t.Fatal(err)
	}
	var stored []byte
	if err := s.db.QueryRow(`SELECT body FROM raw_messages`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if len(stored) >= len(raw)/3 {
		t.Fatalf("raw body not compressed: %d >= %d", len(stored), len(raw)/3)
	}
	got, err := s.RawMessage(t.Context(), "r", 1)
	if err != nil || got != raw {
		t.Fatalf("raw round trip: %q %v", got, err)
	}
}
