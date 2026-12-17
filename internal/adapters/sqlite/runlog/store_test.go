package runlog

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"path/filepath"
	"strings"
	app "teleflow/internal/app/runlog"
	"testing"
	"time"
)

func TestReopenedLogRetainsLadderRawAndExport(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	run := app.Run{ID: "one", Kind: "test", ScenarioID: "scenario", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
	s.Start(run)
	raw := "INVITE sip:b SIP/2.0\r\nAuthorization: Digest secret\r\n continuation-secret\r\nProxy-Authorization: proxy-secret\r\n\r\na=crypto:1 AES inline:key-secret\r\n"
	for i := int64(1); i <= 3; i++ {
		s.Append(app.Entry{RunID: "one", Event: app.Event{Sequence: i, Timestamp: i, Kind: "sip", Level: "info", Source: "action", Message: "Invite", SIPMessage: map[string]any{"callId": "sip-call", "direction": "sent", "method": "INVITE", "raw": raw}}, SIPCallID: "sip-call", Raw: raw})
	}
	run.Outcome = "failed"
	run.Error = "peer unavailable"
	run.FinishedAt = time.Now().UnixMilli()
	run.TestRunID = 7
	s.Finish(run, map[string]any{"error": "peer unavailable"})
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	got, err := s.GetRun(t.Context(), "one")
	if err != nil {
		t.Fatal(err)
	}
	if got.EventCount != 3 || got.Error != "peer unavailable" || got.TestRunID != 7 {
		t.Fatalf("run: %+v", got)
	}
	p, err := s.QueryEvents(t.Context(), "one", app.EventFilter{SIPCallID: "sip-call", Text: "INV", Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Events) != 2 || p.Next != 2 || p.Events[0].SIPMessage["hasRaw"] != true || p.Events[0].SIPMessage["raw"] != nil {
		t.Fatalf("page: %+v", p)
	}
	p, err = s.QueryEvents(t.Context(), "one", app.EventFilter{After: p.Next, Limit: 2})
	if err != nil || len(p.Events) != 1 || p.Next != 0 {
		t.Fatalf("next: %+v %v", p, err)
	}
	body, err := s.RawMessage(t.Context(), "one", 1)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(body, "secret") || !strings.Contains(body, "Authorization: [redacted]") || !strings.Contains(body, "a=crypto:[redacted]") {
		t.Fatalf("unsafe raw: %s", body)
	}
	var count int
	if err := s.db.QueryRow("SELECT count(*) FROM raw_messages").Scan(&count); err != nil || count != 1 {
		t.Fatalf("dedup: %d %v", count, err)
	}
	var out bytes.Buffer
	if err := s.Export(t.Context(), "one", &out); err != nil {
		t.Fatal(err)
	}
	zr, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]string{}
	for _, f := range zr.File {
		r, _ := f.Open()
		b, _ := io.ReadAll(r)
		r.Close()
		files[f.Name] = string(b)
	}
	if !strings.Contains(files["run.json"], "peer unavailable") || strings.Count(files["events.ndjson"], "\n") != 3 || strings.Contains(files["sip.txt"], "secret") || !strings.Contains(files["sip.txt"], "INVITE") {
		t.Fatalf("export: %v", files)
	}
	var version int
	if err := s.db.QueryRow("SELECT version FROM schema_version").Scan(&version); err != nil || version != len(migrations) {
		t.Fatalf("schema: %d %v", version, err)
	}
}

func TestRetentionKeepsPinnedAndRunCursorFilters(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "logs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Now()
	for i, r := range []app.Run{{ID: "old", StartedAt: now.Add(-31 * 24 * time.Hour).UnixMilli()}, {ID: "pin", StartedAt: now.Add(-32 * 24 * time.Hour).UnixMilli(), Pinned: true}, {ID: "new", StartedAt: now.UnixMilli(), ScenarioID: "s"}, {ID: "newer", StartedAt: now.Add(time.Second).UnixMilli(), ScenarioID: "s"}} {
		r.Kind = "run"
		r.Outcome = "completed"
		r.FinishedAt = int64(i + 1)
		s.Start(r)
		s.Finish(r, nil)
	}
	if err := s.Flush(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := s.Retain(t.Context(), now, 30*24*time.Hour, 1<<31); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetRun(t.Context(), "old"); err == nil {
		t.Fatal("expired run retained")
	}
	if _, err := s.GetRun(t.Context(), "pin"); err != nil {
		t.Fatal(err)
	}
	p, err := s.ListRuns(t.Context(), app.RunFilter{ScenarioID: "s", Limit: 1})
	if err != nil || len(p.Runs) != 1 || p.Runs[0].ID != "newer" || p.Next == 0 {
		t.Fatalf("page: %+v %v", p, err)
	}
	p, err = s.ListRuns(t.Context(), app.RunFilter{ScenarioID: "s", Before: p.Next, Limit: 1})
	if err != nil || len(p.Runs) != 1 || p.Runs[0].ID != "new" {
		t.Fatalf("next: %+v %v", p, err)
	}
}

func TestQueueProtectsSIPAndDropsLowestPriority(t *testing.T) {
	s := &Store{capacity: 3, dropped: map[string]int64{}}
	for i, source := range []string{"action", "backend", "library"} {
		s.Append(app.Entry{RunID: "r", Event: app.Event{Sequence: int64(i + 1), Kind: source, Source: source, Level: "info"}})
	}
	s.Append(app.Entry{RunID: "r", Event: app.Event{Sequence: 4, Kind: "sip", Level: "info"}})
	if s.dropped["r"] != 1 {
		t.Fatalf("drops: %v", s.dropped)
	}
	for element := s.queue.Front(); element != nil; element = element.Next() {
		q := element.Value.(*queuedItem)
		if q.entry != nil && q.entry.Source == "library" {
			t.Fatal("library survived ahead of action/backend")
		}
	}
	for i := int64(5); i < 10; i++ {
		s.Append(app.Entry{RunID: "r", Event: app.Event{Sequence: i, Kind: "sip", Level: "info"}})
	}
	n := 0
	for element := s.queue.Front(); element != nil; element = element.Next() {
		q := element.Value.(*queuedItem)
		if q.entry != nil && q.entry.Kind == "sip" {
			n++
		}
	}
	if n != 6 {
		t.Fatalf("lost protected SIP: %d", n)
	}
}

func BenchmarkInsert(b *testing.B) {
	s, err := Open(filepath.Join(b.TempDir(), "logs.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	s.Start(app.Run{ID: "b", Kind: "cli", StartedAt: time.Now().UnixMilli(), Outcome: "running"})
	b.ResetTimer()
	started := time.Now()
	i := 0
	for b.Loop() {
		s.Append(app.Entry{RunID: "b", Event: app.Event{Sequence: int64(i + 1), Kind: "sip", Level: "info", Message: "INVITE", SIPMessage: map[string]any{"direction": "sent", "method": "INVITE"}}})
		i++
	}
	if err := s.Flush(context.Background()); err != nil {
		b.Fatal(err)
	}
	b.StopTimer()
	b.ReportMetric(float64(i)/time.Since(started).Seconds(), "rows/s")
	var n int
	if err := s.db.QueryRow("SELECT count(*) FROM events").Scan(&n); err != nil || n != b.N {
		b.Fatalf("%d %v", n, err)
	}
}
