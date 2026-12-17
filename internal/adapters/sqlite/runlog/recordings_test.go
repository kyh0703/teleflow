package runlog

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/uptrace/bun/driver/sqliteshim"
	app "teleflow/internal/app/runlog"
)

func recordedFile(t *testing.T, s *Store, number int, at int64) app.Recording {
	t.Helper()
	dir := filepath.Join(filepath.Dir(s.path), "recordings")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, fmt.Sprintf("call-%d.wav", number))
	if err := os.WriteFile(path, []byte("private audio"), 0600); err != nil {
		t.Fatal(err)
	}
	return app.Recording{
		ID: fmt.Sprintf("ae124987-0afa-4121-9911-%012d", number), SIPCallID: "wire@host",
		InstanceID: "a", InstanceLabel: "Caller", StartedAt: at, Path: path,
	}
}

func requireRecordings(t *testing.T, s *Store, runID string, want ...app.Recording) {
	t.Helper()
	detail, err := s.GetRunDetail(t.Context(), runID)
	if err != nil || !slices.Equal(detail.Recordings, want) || detail.EventCount != 0 || detail.Dropped+detail.DroppedProtected != 0 {
		t.Fatalf("%s: detail=%+v, want recordings=%+v, err=%v", runID, detail, want, err)
	}
}

func requireRemoved(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected removal of %s, got %v", path, err)
	}
}

func TestRecordingMigrationAndReopenPreserveAudioWithoutEventsOrExport(t *testing.T) {
	path := filepath.Join(t.TempDir(), "logs.db")
	db, err := sql.Open(sqliteshim.ShimName, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, migration := range migrations[:8] {
		if _, err := db.Exec(migration); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`CREATE TABLE schema_version(version INTEGER NOT NULL);
		INSERT INTO schema_version VALUES(8);
		INSERT INTO runs(id,kind,started_at,outcome,pinned) VALUES('legacy','run',100,'completed',1);
		INSERT INTO settings VALUES('retention','{"days":30,"maxBytes":67108864,"storeRaw":true}')`); err != nil {
		t.Fatal(err)
	}
	s, err := open(path, make(chan time.Time))
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if s != nil {
			s.Close()
		}
	}()
	requireRecordings(t, s, "legacy")
	s.capacity, s.protectedLimit = 1, 1
	now := time.Now().UnixMilli()
	r := app.Run{ID: "new", Kind: "run", StartedAt: now, Outcome: "running"}
	s.Start(r)
	first := recordedFile(t, s, 1, now)
	second := recordedFile(t, s, 2, now+100)
	second.InstanceID, second.InstanceLabel = "b", "Receiver"
	s.Append(app.Entry{RunID: r.ID, Recording: &second})
	s.Append(app.Entry{RunID: r.ID, Recording: &first})
	r.Outcome = "completed"
	s.Finish(r, nil)
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s = nil
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	requireRecordings(t, reopened, "legacy")
	requireRecordings(t, reopened, r.ID, first, second)
	var out bytes.Buffer
	if err := reopened.Export(t.Context(), r.ID, &out); err != nil {
		t.Fatal(err)
	}
	z, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range z.File {
		f, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(f)
		f.Close()
		if err != nil || filepath.Ext(file.Name) == ".wav" || bytes.Contains(body, []byte(first.ID)) || bytes.Contains(body, []byte("private audio")) || file.Name == "events.ndjson" && len(body) > 0 {
			t.Fatalf("unexpected export %s: %s %v", file.Name, body, err)
		}
	}
}

func TestRecordingRejectsUnmanagedFilesAndTamperedNames(t *testing.T) {
	s := openTemp(t)
	now := time.Now().UnixMilli()
	s.Start(app.Run{ID: "r", Kind: "run", StartedAt: now, Outcome: "completed"})
	valid := recordedFile(t, s, 1, now)
	s.Append(app.Entry{RunID: "r", Recording: &valid})
	outside := filepath.Join(filepath.Dir(s.path), "call-2.wav")
	other := filepath.Join(filepath.Dir(valid.Path), "call-other.wav")
	for i, path := range []string{outside, other} {
		if err := os.WriteFile(path, []byte("unmanaged"), 0600); err != nil {
			t.Fatal(err)
		}
		rec := valid
		rec.ID, rec.Path = fmt.Sprintf("430067e7-6efa-463f-8d9e-%012d", i), path
		s.Append(app.Entry{RunID: "r", Recording: &rec})
	}
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	requireRecordings(t, s, "r", valid)
	if _, err := s.db.Exec(`UPDATE recordings SET filename=? WHERE id=?`, "../call-2.wav", valid.ID); err != nil {
		t.Fatal(err)
	}
	requireRecordings(t, s, "r")
	if err := s.Delete(t.Context(), "r"); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{valid.Path, outside, other} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("unmanaged file removed: %v", err)
		}
	}
}

func TestRecordingRejectsReplacedDirectoryAndFileLinks(t *testing.T) {
	for _, directory := range []bool{false, true} {
		t.Run(fmt.Sprintf("directory=%v", directory), func(t *testing.T) {
			s := openTemp(t)
			now := time.Now().UnixMilli()
			s.Start(app.Run{ID: "r", Kind: "run", StartedAt: now, Outcome: "completed"})
			rec := recordedFile(t, s, 1, now)
			s.Append(app.Entry{RunID: "r", Recording: &rec})
			if err := s.Flush(t.Context()); err != nil {
				t.Fatal(err)
			}
			path := rec.Path
			if directory {
				path = filepath.Dir(path)
			}
			if err := os.Rename(path, path+".moved"); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(path+".moved", path); err != nil {
				t.Skipf("symlinks unavailable: %v", err)
			}
			requireRecordings(t, s, "r")
			if err := s.Clear(t.Context()); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(rec.Path); err != nil {
				t.Fatalf("link or linked file removed: %v", err)
			}
		})
	}
}

func TestRecordingDeleteScopedToRunAndClearPreservesRunningFiles(t *testing.T) {
	s := openTemp(t)
	now := time.Now().UnixMilli()
	s.Start(app.Run{ID: "done", Kind: "run", StartedAt: now, Outcome: "completed"})
	s.Start(app.Run{ID: "active", Kind: "run", StartedAt: now, Outcome: "running"})
	first := recordedFile(t, s, 1, now)
	other := recordedFile(t, s, 2, now)
	active := recordedFile(t, s, 3, now)
	unmanaged := recordedFile(t, s, 4, now)
	s.Append(app.Entry{RunID: "done", Recording: &first})
	s.Append(app.Entry{RunID: "done", Recording: &other})
	s.Append(app.Entry{RunID: "active", Recording: &active})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if err := s.DeleteRecording(ctx, "done", first.ID); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled delete: %v", err)
	}
	if err := s.DeleteRecording(t.Context(), "active", first.ID); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("wrong run: %v", err)
	}
	requireRecordings(t, s, "done", first, other)
	if err := s.DeleteRecording(t.Context(), "done", first.ID); err != nil {
		t.Fatal(err)
	}
	requireRemoved(t, first.Path)
	requireRecordings(t, s, "done", other)
	if err := s.Clear(t.Context()); err != nil {
		t.Fatal(err)
	}
	requireRemoved(t, other.Path)
	requireRecordings(t, s, "active", active)
	if _, err := os.Stat(unmanaged.Path); err != nil {
		t.Fatal(err)
	}
}

func TestRecordingRetentionExpiresAudioIndependentlyOfRun(t *testing.T) {
	s := openTemp(t)
	now := time.Now()
	old := now.Add(-72 * time.Hour).UnixMilli()
	s.Start(app.Run{ID: "pin", Kind: "run", StartedAt: old, Outcome: "completed", Pinned: true})
	s.Start(app.Run{ID: "active", Kind: "run", StartedAt: old, Outcome: "running"})
	expired := recordedFile(t, s, 1, old)
	fresh := recordedFile(t, s, 2, now.UnixMilli())
	active := recordedFile(t, s, 3, old)
	s.Append(app.Entry{RunID: "pin", Recording: &expired})
	s.Append(app.Entry{RunID: "pin", Recording: &fresh})
	s.Append(app.Entry{RunID: "active", Recording: &active})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := s.Retain(t.Context(), now, 24*time.Hour, 1<<40); err != nil {
		t.Fatal(err)
	}
	requireRecordings(t, s, "pin", expired, fresh)
	r := app.Retention{Days: 30, RecordingDays: 1, MaxBytes: 64 << 20}
	if _, err := s.SetRetention(t.Context(), r); err != nil {
		t.Fatal(err)
	}
	requireRemoved(t, expired.Path)
	requireRecordings(t, s, "pin", fresh)
	requireRecordings(t, s, "active", active)
	if err := s.Delete(t.Context(), "pin"); err != nil {
		t.Fatal(err)
	}
	requireRemoved(t, fresh.Path)
}

func TestRecordingInterruptedCleanupResumesAfterReopen(t *testing.T) {
	s := openTemp(t)
	now := time.Now().UnixMilli()
	s.Start(app.Run{ID: "r", Kind: "run", StartedAt: now, Outcome: "completed"})
	rec := recordedFile(t, s, 1, now)
	s.Append(app.Entry{RunID: "r", Recording: &rec})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec(`DELETE FROM runs WHERE id='r'`); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(s.path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	requireRemoved(t, rec.Path)
}

func TestRecordingFollowsExpiredOrSizeEvictedRun(t *testing.T) {
	s := openTemp(t)
	now := time.Now()
	old := now.Add(-72 * time.Hour).UnixMilli()
	s.Start(app.Run{ID: "old", Kind: "run", StartedAt: old, Outcome: "completed"})
	s.Start(app.Run{ID: "new", Kind: "run", StartedAt: now.UnixMilli(), Outcome: "completed"})
	first := recordedFile(t, s, 1, old)
	second := recordedFile(t, s, 2, now.UnixMilli())
	s.Append(app.Entry{RunID: "old", Recording: &first})
	s.Append(app.Entry{RunID: "new", Recording: &second})
	if err := s.Flush(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := s.Retain(t.Context(), now, 24*time.Hour, 1<<40); err != nil {
		t.Fatal(err)
	}
	requireRemoved(t, first.Path)
	requireRecordings(t, s, "new", second)
	if err := s.Retain(t.Context(), now, 24*time.Hour, 0); err != nil {
		t.Fatal(err)
	}
	requireRemoved(t, second.Path)
}
