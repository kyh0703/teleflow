package runlog

import (
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"testing"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"
	"teleflow/internal/app/execution/testhistory"
	app "teleflow/internal/app/runlog"
)

func TestV1DatabaseMigratesAndKeepsRunsAndEvents(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	db, err := sql.Open(sqliteshim.ShimName, (&url.URL{Scheme: "file", Path: filepath.ToSlash(path)}).String())
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	for _, stmt := range []string{
		`CREATE TABLE schema_version(version INTEGER NOT NULL)`,
		migrations[0],
		`INSERT INTO schema_version(version) VALUES(1)`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	verdict := `{"passed":false,"execution":"completed","callChecks":[{"failures":[{"callId":"c1","step":"RX INVITE","reason":"late"}]}]}`
	for _, r := range []struct {
		id, outcome string
		verdict     any
	}{{"old-pass", "completed", nil}, {"old-fail", "failed", nil}, {"old-verdict", "completed", []byte(verdict)}} {
		if _, err := db.Exec(`INSERT INTO runs(id,kind,started_at,finished_at,outcome,event_count,verdict) VALUES(?,?,?,?,?,2,?)`, r.id, "test", now, now+10, r.outcome, r.verdict); err != nil {
			t.Fatal(err)
		}
		for seq, method := range []string{"INVITE", "INVITE"} {
			if _, err := db.Exec(`INSERT INTO events(run_id,seq,ts,kind,level,source,instance_id,message,sip_call_id,data) VALUES(?,?,?,?,?,?,?,?,?,?)`, r.id, seq+1, now+int64(seq), "sip", "info", "action", "a", method, "c1", []byte(`{"sipMessage":{"reasonPhrase":"OK"}}`)); err != nil {
				t.Fatal(err)
			}
			code := any(nil)
			if seq == 1 {
				code = 200
			}
			if _, err := db.Exec(`INSERT INTO sip_messages(run_id,seq,sip_call_id,direction,method,code,from_user,to_user) VALUES(?,?,?,?,?,?,?,?)`, r.id, seq+1, "c1", "sent", method, code, "100", "200"); err != nil {
				t.Fatal(err)
			}
		}
	}
	db.Close()

	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var version int
	if err := s.db.QueryRow(`SELECT version FROM schema_version`).Scan(&version); err != nil || version != len(migrations) {
		t.Fatalf("schema: %d %v", version, err)
	}
	page, err := s.ListRuns(t.Context(), app.RunFilter{})
	if err != nil || len(page.Runs) != 3 {
		t.Fatalf("runs lost: %+v %v", page, err)
	}
	events, err := s.QueryEvents(t.Context(), "old-pass", app.EventFilter{})
	if err != nil || len(events.Events) != 2 {
		t.Fatalf("events lost: %+v %v", events, err)
	}
	for id, want := range map[string]bool{"old-pass": false, "old-fail": true, "old-verdict": true} {
		var failed bool
		if err := s.db.QueryRow(`SELECT failed FROM runs WHERE id=?`, id).Scan(&failed); err != nil || failed != want {
			t.Fatalf("%s failed=%v %v", id, failed, err)
		}
	}
	calls := callsByID(t, s, "old-verdict", app.CallFilter{})
	if c := calls["c1"]; c.Result != "failed" || c.Reason != "RX INVITE: late" || c.FinalCode != 200 || c.Messages != 2 {
		t.Fatalf("lazy summary: %+v", calls)
	}
	calls = callsByID(t, s, "old-pass", app.CallFilter{})
	if c := calls["c1"]; c.Result != "passed" || c.FromUser != "100" {
		t.Fatalf("lazy summary: %+v", calls)
	}
}

func TestAgeRetentionKeepsFiftyNewestFailedRuns(t *testing.T) {
	s := openTemp(t)
	now := time.Now()
	old := now.Add(-40 * 24 * time.Hour)
	for i := range 53 {
		r := app.Run{ID: fmt.Sprintf("failed-%02d", i), Kind: "test", StartedAt: old.Add(time.Duration(i) * time.Minute).UnixMilli(), Outcome: "failed"}
		s.Start(r)
		if i == 52 {
			r.Outcome = "completed"
			s.Finish(r, testhistory.Verdict{Passed: false})
			continue
		}
		s.Finish(r, nil)
	}
	for _, r := range []app.Run{{ID: "old-pass", StartedAt: old.Add(time.Hour).UnixMilli()}, {ID: "old-pinned", StartedAt: old.UnixMilli(), Pinned: true}} {
		r.Kind, r.Outcome = "run", "completed"
		s.Start(r)
		s.Finish(r, nil)
	}
	s.Start(app.Run{ID: "old-running", Kind: "run", StartedAt: old.UnixMilli(), Outcome: "running"})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := s.Retain(t.Context(), now, 30*24*time.Hour, 1<<40); err != nil {
		t.Fatal(err)
	}
	exists := func(id string) bool {
		_, err := s.GetRun(t.Context(), id)
		return err == nil
	}
	for _, id := range []string{"failed-00", "failed-01", "failed-02", "old-pass"} {
		if exists(id) {
			t.Errorf("%s survived age retention", id)
		}
	}
	for i := 3; i <= 52; i++ {
		if id := fmt.Sprintf("failed-%02d", i); !exists(id) {
			t.Errorf("recent failed run %s deleted", id)
		}
	}
	for _, id := range []string{"old-pinned", "old-running"} {
		if !exists(id) {
			t.Errorf("%s deleted", id)
		}
	}
}

func TestSetRetentionValidatesPersistsAndApplies(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defaults := app.Retention{Days: 30, MaxBytes: 2 << 30, StoreRaw: true}
	st, err := s.Storage(t.Context())
	if err != nil || st.Retention != defaults || st.Path != path {
		t.Fatalf("defaults: %+v %v", st, err)
	}
	for _, bad := range []app.Retention{
		{Days: 0, MaxBytes: 2 << 30},
		{Days: 3651, MaxBytes: 2 << 30},
		{Days: 30, RecordingDays: -1, MaxBytes: 2 << 30},
		{Days: 30, RecordingDays: 3651, MaxBytes: 2 << 30},
		{Days: 30, MaxBytes: 64<<20 - 1},
		{Days: 30, MaxBytes: 1<<40 + 1},
	} {
		if _, err := s.SetRetention(t.Context(), bad); err == nil {
			t.Errorf("accepted %+v", bad)
		}
	}
	if st, err = s.Storage(t.Context()); err != nil || st.Retention != defaults {
		t.Fatalf("invalid retention changed settings: %+v %v", st, err)
	}
	now := time.Now()
	for _, r := range []app.Run{{ID: "ten-days", StartedAt: now.Add(-10 * 24 * time.Hour).UnixMilli()}, {ID: "today", StartedAt: now.UnixMilli()}} {
		r.Kind, r.Outcome = "run", "completed"
		s.Start(r)
		s.Finish(r, nil)
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	want := app.Retention{Days: 7, RecordingDays: 3650, MaxBytes: 64 << 20, StoreRaw: false}
	st, err = s.SetRetention(t.Context(), want)
	if err != nil || st.Retention != want || st.Runs != 1 {
		t.Fatalf("set: %+v %v", st, err)
	}
	if _, err := s.GetRun(t.Context(), "ten-days"); err == nil {
		t.Fatal("new retention not applied immediately")
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if st, err = s.Storage(t.Context()); err != nil || st.Retention != want {
		t.Fatalf("retention not persisted: %+v %v", st, err)
	}
}

func TestDisabledRawStorageKeepsMetadataOnly(t *testing.T) {
	s := openTemp(t)
	if _, err := s.SetRetention(t.Context(), app.Retention{Days: 30, MaxBytes: 2 << 30}); err != nil {
		t.Fatal(err)
	}
	s.Start(app.Run{ID: "r", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"})
	appendWire(s, "r", 1, time.Now().UnixMilli(), wire{callID: "c", direction: "sent", method: "INVITE", from: "1", to: "2"})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	var stored int
	if err := s.db.QueryRow(`SELECT count(*) FROM raw_messages`).Scan(&stored); err != nil || stored != 0 {
		t.Fatalf("raw stored: %d %v", stored, err)
	}
	p, err := s.QueryEvents(t.Context(), "r", app.EventFilter{})
	if err != nil || len(p.Events) != 1 || p.Events[0].SIPMessage["method"] != "INVITE" || p.Events[0].SIPMessage["hasRaw"] != nil {
		t.Fatalf("metadata: %+v %v", p, err)
	}
	if _, err := s.RawMessage(t.Context(), "r", 1); !errors.Is(err, ErrRawNotStored) {
		t.Fatalf("raw error: %v", err)
	}
}

func TestInspectorReopensIndividualSIPObservations(t *testing.T) {
	const callID = "call-42@example.test"
	const invite = "INVITE sip:200@example.test SIP/2.0\r\nCall-ID: " + callID + "\r\nCSeq: 42 INVITE\r\n"
	observations := []struct {
		offset                                           int64
		phone, direction, source, destination, transport string
	}{
		{12, "caller", "sent", "[2001:db8::100]:52744", "[2001:db8::1]:8443", "WSS"},
		{31, "callee", "received", "192.0.2.1:5060", "192.0.2.200:5072", "UDP"},
		{531, "callee", "received", "192.0.2.1:5060", "192.0.2.200:5072", "UDP"},
	}
	for _, storeRaw := range []bool{false, true} {
		t.Run(fmt.Sprintf("StoreRaw=%t", storeRaw), func(t *testing.T) {
			s := openTemp(t)
			if _, err := s.SetRetention(t.Context(), app.Retention{Days: 7, MaxBytes: 64 << 20, StoreRaw: storeRaw}); err != nil {
				t.Fatal(err)
			}
			run := app.Run{ID: "call", Kind: "run", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
			s.Start(run)
			for i, o := range observations {
				entry, ok := app.FromPayload(run.ID, "scenario:action-log", map[string]any{
					"sequence": i + 1, "timestamp": run.StartedAt + o.offset, "instanceId": o.phone, "source": "sip", "message": "INVITE",
					"sipMessage": map[string]any{
						"direction": o.direction, "method": "INVITE", "callId": callID, "cseq": uint32(42),
						"sourceAddr": o.source, "destinationAddr": o.destination, "transport": o.transport,
						"raw": invite + "Authorization: Digest response=\"secret\"\r\n\r\n",
					},
				})
				if !ok {
					t.Fatalf("dropped observation %d", i+1)
				}
				s.Append(entry)
			}
			run.Outcome, run.FinishedAt = "completed", run.StartedAt+1000
			s.Finish(run, nil)
			if err := s.Close(); err != nil {
				t.Fatal(err)
			}

			reopened, err := Open(s.path)
			if err != nil {
				t.Fatal(err)
			}
			defer reopened.Close()
			page, err := reopened.QueryEvents(t.Context(), run.ID, app.EventFilter{SIPOnly: true, SIPCallID: callID})
			if err != nil || len(page.Events) != len(observations) {
				t.Fatalf("expected each wire observation after reopen: %+v %v", page, err)
			}
			for i, want := range observations {
				e := page.Events[i]
				m := e.SIPMessage
				if e.Sequence != int64(i+1) || e.Timestamp != run.StartedAt+want.offset || e.InstanceID != want.phone ||
					m["callId"] != callID || m["cseq"] != float64(42) || m["direction"] != want.direction ||
					m["sourceAddr"] != want.source || m["destinationAddr"] != want.destination || m["transport"] != want.transport {
					t.Errorf("observation %d: got %+v, want %+v", i+1, e, want)
				}
				if m["raw"] != nil || (m["hasRaw"] == true) != storeRaw {
					t.Errorf("unexpected raw availability for observation %d", i+1)
				}
				body, err := reopened.RawMessage(t.Context(), run.ID, e.Sequence)
				if storeRaw {
					if err != nil || body != invite+"Authorization: [redacted]\r\n\r\n" {
						t.Errorf("expected redacted INVITE for observation %d: %v", i+1, err)
					}
				} else if body != "" || !errors.Is(err, ErrRawNotStored) {
					t.Errorf("expected no raw body for observation %d: %v", i+1, err)
				}
			}
		})
	}
}

func TestClearDeletesPinnedButNotRunningRuns(t *testing.T) {
	s := openTemp(t)
	now := time.Now().UnixMilli()
	for _, r := range []app.Run{{ID: "pinned", Pinned: true}, {ID: "plain"}} {
		r.Kind, r.StartedAt, r.Outcome = "run", now, "completed"
		s.Start(r)
		appendWire(s, r.ID, 1, now, wire{callID: "c", direction: "sent", method: "INVITE"})
		s.Finish(r, nil)
	}
	s.Start(app.Run{ID: "running", Kind: "run", StartedAt: now, Outcome: "running"})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	st, err := s.Storage(t.Context())
	if err != nil || st.Runs != 3 || st.Pinned != 1 || st.Bytes <= 0 {
		t.Fatalf("storage: %+v %v", st, err)
	}
	if err := s.Clear(t.Context()); err != nil {
		t.Fatal(err)
	}
	st, err = s.Storage(t.Context())
	if err != nil || st.Runs != 1 || st.Pinned != 0 {
		t.Fatalf("after clear: %+v %v", st, err)
	}
	if _, err := s.GetRun(t.Context(), "running"); err != nil {
		t.Fatalf("running run cleared: %v", err)
	}
	for _, table := range []string{"events", "sip_messages", "raw_messages", "calls"} {
		var n int
		if err := s.db.QueryRow(`SELECT count(*) FROM ` + table + ` WHERE run_id!='running'`).Scan(&n); err != nil || n != 0 {
			t.Fatalf("orphaned %s: %d %v", table, n, err)
		}
	}
}

func TestListRunsByTestRunID(t *testing.T) {
	s := openTemp(t)
	for i, id := range []string{"a", "b"} {
		r := app.Run{ID: id, Kind: "test", StartedAt: time.Now().UnixMilli(), Outcome: "running"}
		s.Start(r)
		r.Outcome, r.TestRunID = "completed", int64(i+10)
		s.Finish(r, nil)
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	p, err := s.ListRuns(t.Context(), app.RunFilter{TestRunID: 11})
	if err != nil || len(p.Runs) != 1 || p.Runs[0].ID != "b" {
		t.Fatalf("linked run: %+v %v", p, err)
	}
}
